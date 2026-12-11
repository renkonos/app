#!/usr/bin/env bun
import { extractPdfText } from "./adapters/pdf";

const path = process.argv[2];
if (!path) {
  process.stderr.write("usage: pdf-extract-stdout.ts <path>\n");
  process.exit(2);
}
const text = await extractPdfText(await Bun.file(path).bytes());
process.stdout.write(text);
