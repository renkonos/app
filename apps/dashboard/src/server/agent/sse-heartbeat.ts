const PING = new TextEncoder().encode(": ping\n\n");

/**
 * Sends an SSE comment while a run is quiet. A proxy then keeps the connection,
 * and a write to a dead one fails, so the server lets go of it.
 *
 * It relies on the source writing one whole event per chunk.
 */
export const withHeartbeat = (
  response: Response,
  intervalMs = 15_000,
): Response => {
  if (!response.body) return response;
  const reader = response.body.getReader();
  let timer: ReturnType<typeof setInterval> | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      timer = setInterval(() => {
        // Not when the reader is behind: then the connection is not quiet.
        if ((controller.desiredSize ?? 0) > 0) controller.enqueue(PING);
      }, intervalMs);
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (!done) return controller.enqueue(value);
        clearInterval(timer);
        controller.close();
      } catch (error) {
        clearInterval(timer);
        controller.error(error);
      }
    },
    cancel(reason) {
      clearInterval(timer);
      return reader.cancel(reason);
    },
  });
  return new Response(body, response);
};
