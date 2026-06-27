declare module 'selfsigned' {
  interface SelfsignedOptions {
    keySize?: number
    days?: number
    algorithm?: string
  }

  interface SelfsignedPems {
    private: string
    public: string
    cert: string
  }

  function generate(
    attrs: Array<{ name: string; value: string }>,
    options?: SelfsignedOptions
  ): SelfsignedPems

  export default { generate }
}
