import { afterEach, expect, it } from "bun:test";
import { renderToString } from "react-dom/server";
import { useSpeech } from "./use-speech";

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

afterEach(() => {
  if (originalWindow) {
    Object.defineProperty(globalThis, "window", originalWindow);
  } else {
    Reflect.deleteProperty(globalThis, "window");
  }
});

type ProbeProps = { enabled: boolean };

function Probe({ enabled }: ProbeProps) {
  const speech = useSpeech({ enabled, messages: [], status: "ready" });
  return <output>{speech.available ? "available" : "hidden"}</output>;
}

it.each([
  [false, "hidden"],
  [true, "available"],
])(
  "renders the same speech state as the server when browser speech exists (sidecar %p)",
  (enabled, expected) => {
    const server = renderToString(<Probe enabled={enabled} />);
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { speechSynthesis: {} },
    });

    expect(renderToString(<Probe enabled={enabled} />)).toBe(server);
    expect(server).toContain(expected);
  },
);
