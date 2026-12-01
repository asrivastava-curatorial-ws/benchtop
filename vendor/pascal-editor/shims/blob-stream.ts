/**
 * blob-stream for pdfkit's browser build, without Node's stream module: gathers the
 * document's chunks and hands them back as a Blob when pdfkit ends the stream.
 */
type Listener = (...args: unknown[]) => void;

export default function blobStream() {
  const chunks: BlobPart[] = [];
  const listeners = new Map<string, Listener[]>();
  const emit = (event: string, ...args: unknown[]) => {
    for (const listener of listeners.get(event) ?? []) listener(...args);
  };
  const stream = {
    write(chunk: unknown): boolean {
      chunks.push(chunk instanceof Uint8Array ? chunk.slice() : typeof chunk === 'string' ? chunk : new Uint8Array(chunk as ArrayBuffer));
      return true;
    },
    end(chunk?: unknown): void {
      if (chunk !== undefined && chunk !== null) stream.write(chunk);
      emit('finish');
      emit('close');
    },
    on(event: string, listener: Listener) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return stream;
    },
    once(event: string, listener: Listener) {
      const wrapped: Listener = (...args) => {
        stream.off(event, wrapped);
        listener(...args);
      };
      return stream.on(event, wrapped);
    },
    off(event: string, listener: Listener) {
      listeners.set(
        event,
        (listeners.get(event) ?? []).filter((l) => l !== listener),
      );
      return stream;
    },
    removeListener(event: string, listener: Listener) {
      return stream.off(event, listener);
    },
    emit,
    toBlob(type?: string): Blob {
      return new Blob(chunks, type ? { type } : undefined);
    },
    toBlobURL(type?: string): string {
      return URL.createObjectURL(stream.toBlob(type));
    },
  };
  return stream;
}
