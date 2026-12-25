import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as icons from "./renkon-icons";

const { RenkonMarkIcon, ...nouns } = icons;
const seeds = (Icon: typeof RenkonMarkIcon) =>
  renderToStaticMarkup(createElement(Icon)).split("icon-seed").length - 1;

test.each(Object.entries(nouns))("%s holds exactly one seed", (_, Icon) => {
  expect(seeds(Icon)).toBe(1);
});

test("the mark holds none", () => {
  expect(seeds(RenkonMarkIcon)).toBe(0);
});
