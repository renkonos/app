import { describe, expect, it } from "bun:test";
import { renderToString } from "react-dom/server";
import { DataChart } from "./data-chart";

describe("DataChart", () => {
  it("renders a titled chart caption", () => {
    const html = renderToString(
      <DataChart
        spec={{
          type: "bar",
          title: "Docs per week",
          data: [
            { label: "w1", value: 3 },
            { label: "w2", value: 5 },
          ],
        }}
      />,
    );
    expect(html).toContain("<figcaption");
    expect(html).toContain("Docs per week");
  });
});
