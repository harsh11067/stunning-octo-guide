-- Exposure Index: how much XLM sits behind Ed25519 public keys, and how much of
-- that hasn't moved in years. Source: SDF's public Hubble dataset on BigQuery.
-- Tables and columns follow github.com/stellar/stellar-dbt-public
-- (models/marts/ledger_current_state/{accounts_current,account_signers_current}.sql).
--
-- STATUS: not run yet. BigQuery bills by bytes scanned, so check first:
--   bq query --use_legacy_sql=false --dry_run < scripts/exposure-index.sql
--
-- "Dormant" uses closed_at, the last change of ANY kind to the account. Incoming
-- payments count as activity, so the dormant figures are a lower bound.
WITH accounts AS (
  SELECT account_id, balance, master_weight, threshold_medium, closed_at
  FROM `crypto-stellar.crypto_stellar_dbt.accounts_current`
  WHERE NOT deleted
),
-- A G... signer is an Ed25519 key. The master key appears here as well.
ed25519 AS (
  SELECT account_id, SUM(weight) AS weight
  FROM `crypto-stellar.crypto_stellar_dbt.account_signers_current`
  WHERE NOT deleted AND weight > 0 AND STARTS_WITH(signer, 'G')
  GROUP BY account_id
),
classified AS (
  SELECT
    a.*,
    COALESCE(e.weight, 0) >= GREATEST(a.threshold_medium, 1) AS exposed,
    ROW_NUMBER() OVER (ORDER BY a.balance DESC) AS size_rank
  FROM accounts AS a
  LEFT JOIN ed25519 AS e USING (account_id)
)
SELECT
  CURRENT_DATE() AS snapshot_date,
  MAX(closed_at) AS data_through,
  COUNT(*) AS accounts,
  COUNTIF(exposed) AS exposed_accounts,
  SUM(balance) AS xlm_total,
  SUM(IF(exposed, balance, 0)) AS xlm_exposed,
  SUM(IF(exposed AND closed_at < TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 365 DAY), balance, 0)) AS xlm_exposed_dormant_1y,
  SUM(IF(exposed AND closed_at < TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 730 DAY), balance, 0)) AS xlm_exposed_dormant_2y,
  SUM(IF(exposed AND closed_at < TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 1826 DAY), balance, 0)) AS xlm_exposed_dormant_5y,
  SUM(IF(exposed AND size_rank <= 100, balance, 0)) AS xlm_exposed_top_100,
  SUM(IF(exposed AND size_rank <= 1000, balance, 0)) AS xlm_exposed_top_1000
FROM classified;
