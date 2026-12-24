#[contractclient(name = "CanaryClient")]
trait Canary {
    fn is_tripped(env: Env) -> bool;
}

/// Fails closed: a canary that can't be read counts as tripped.
fn ed25519_is_trusted(env: &Env, canary: &Address) -> bool {
    CanaryClient::new(env, canary).try_is_tripped() == Ok(Ok(false))
}
