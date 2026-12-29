declare module 'signalsmith-stretch' {
  export type StretchNode = AudioWorkletNode & {
    addBuffers(buffers: Float32Array[]): Promise<number>
    schedule(opts: {
      output?: number
      active?: boolean
      input?: number
      rate?: number
      semitones?: number
      tonalityHz?: number
      formantSemitones?: number
      formantCompensation?: boolean
      formantBaseHz?: number
    }): Promise<unknown>
    latency(): Promise<number>
    configure(opts: { blockMs?: number; intervalMs?: number; splitComputation?: boolean }): Promise<unknown>
    dropBuffers(): Promise<unknown>
  }
  const create: (ctx: BaseAudioContext, options?: AudioWorkletNodeOptions) => Promise<StretchNode>
  export default create
}
