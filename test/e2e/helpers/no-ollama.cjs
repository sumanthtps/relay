// Keeps a test away from the Ollama on this Mac.
const real = globalThis.fetch
globalThis.fetch = (input, init) => String(input?.url ?? input).includes(':11434') ? Promise.reject(new Error('off')) : real(input, init)
