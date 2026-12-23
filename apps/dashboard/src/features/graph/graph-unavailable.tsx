import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@renkonos/ui";
import { MonitorX } from "lucide-react";

/** Neither WebGPU nor WebGL 2 started, or the renderer chunk did not load. */
export const GraphUnavailable = () => (
  <Empty
    role="alert"
    className="absolute inset-0 z-10 justify-center border-none"
  >
    <EmptyHeader>
      <EmptyMedia variant="icon">
        <MonitorX aria-hidden />
      </EmptyMedia>
      <EmptyTitle>The graph could not start</EmptyTitle>
      <EmptyDescription>
        Reload the page. If that does not help, turn on hardware acceleration or
        use a browser with WebGPU or WebGL 2.
      </EmptyDescription>
    </EmptyHeader>
  </Empty>
);
