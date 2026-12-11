import { expect, test } from "bun:test";
import { shellEnvOverrides } from "./env";

test("shellEnvOverrides flags only keys the shell sets differently", () => {
  const file = { A: "file", B: "same", C: "unset-in-shell", D: "$HOME/x" };
  const env = { A: "shell", B: "same", D: "/Users/me/x" };
  expect(shellEnvOverrides(file, env)).toEqual(["A"]);
});
