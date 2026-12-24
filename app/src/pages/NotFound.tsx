import { Page, type PageProps } from "./Page.tsx";

export default function NotFound({ look, ready }: PageProps) {
  return (
    <Page title="No star here" look={look} ready={ready} view={["hero", 0]} lead="This link leads to a page that doesn't exist.">
      <div className="row" style={{ gap: "14px 26px" }}>
        <a href="#/" className="btn solid">Go to the front page</a>
        <a href="#/radar" className="link">Scan an address</a>
      </div>
    </Page>
  );
}
