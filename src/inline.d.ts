declare module '*?inline' {
  const script: string;
  export default script;
}
declare module '*.wasm' {
  const gzipBase64: string;
  export default gzipBase64;
}
