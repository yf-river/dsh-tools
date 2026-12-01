/** The module system's per-bundle require, injected by the client bundle wrapper. */
declare const require: {
  (specifier: string): unknown
  async(specifier: string): Promise<unknown>
}
