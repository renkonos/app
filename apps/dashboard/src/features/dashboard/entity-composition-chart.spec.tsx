import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { EntityCompositionChart } from "./entity-composition-chart";

test("no bar is wider than its track when Other is the largest row", () => {
  const entityTypes = ["a", "b", "c", "d", "e", "f", "g", "h", "i"].map(
    (type) => ({ type, count: 9 }),
  );
  const html = renderToStaticMarkup(
    <EntityCompositionChart entityTypes={entityTypes} />,
  );
  const widths = [...html.matchAll(/width:([\d.]+)%/g)].map((m) =>
    Number(m[1]),
  );

  expect(widths).toHaveLength(7);
  expect(Math.max(...widths)).toBe(100);
});
