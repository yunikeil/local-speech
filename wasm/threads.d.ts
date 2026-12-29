export function initialize(wasm:ArrayBuffer, mt:ArrayBuffer | undefined, threads:number):Promise<{
 functions:Record<string,(...args:number[])=>number>;
 memory: WebAssembly.Memory;
 threads:number;
}>
