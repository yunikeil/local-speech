// Adapted from dkaraush/tinyasr web/index.html (Apache-2.0).
// The helper and parent must agree on the shared control block and TLS layout.
const helper = "\n// A helper thread of either engine: the same module on the shared memory, its own stack and thread-local\n// storage; runs its share of every parallel step (see parallel_for there)\nonmessage = ev => {\n  const w = ev.data;\n  const e = new WebAssembly.Instance(w.mod, { env: { memory: w.memory, now: () => performance.now() / 1000, parallel_for: () => { throw new Error(\"nested parallel step\"); } } }).exports;\n  e.__stack_pointer.value = w.top; e.__wasm_init_tls(w.tls);\n  postMessage(\"up\");\n  const ctl = w.ctl, runTask = e[w.name + \"_web_task\"]; let seen = 0;\n  for (;;) {\n    for (let k = 0; Atomics.load(ctl, 0) === seen; k++) if (k > w.spin) Atomics.wait(ctl, 0, seen);\n    seen = Atomics.load(ctl, 0);\n    const n = ctl[1], task = ctl[4], ctx = ctl[5];\n    for (;;) { const i = Atomics.add(ctl, 2, 1); if (i >= n) break; runTask(task, ctx, i); }\n    Atomics.add(ctl, 3, 1); Atomics.notify(ctl, 3);\n  }\n};\n";

// Each engine has its own memory and helpers: live recognition and language ID can run concurrently.
let MEM, H = 0, ctl, runTask;
const SPIN = 2000;  // checks before sleeping (the next step usually comes within microseconds)
function parallel_for(n, task, ctx) {
  ctl[1] = n; ctl[4] = task; ctl[5] = ctx; Atomics.store(ctl, 2, 0); Atomics.store(ctl, 3, 0);
  Atomics.add(ctl, 0, 1); Atomics.notify(ctl, 0);
  for (;;) { const i = Atomics.add(ctl, 2, 1); if (i >= n) break; runTask(task, ctx, i); }
  // every helper reports once per step (all of them started before the first): ctx is not used after this returns
  for (let k = 0, done; (done = Atomics.load(ctl, 3)) < H; k++) if (k > SPIN) Atomics.wait(ctl, 3, done, 1);
}
async function instantiate(m, name) {
  const now = () => performance.now() / 1000;
  if (m.mt && m.threads > 1 && self.crossOriginIsolated && typeof SharedArrayBuffer === "function") {
    const helpers = [];
    let src, timeout;
    try {
      MEM = new WebAssembly.Memory({ initial: 1024, maximum: 16384, shared: true });
      ctl = new Int32Array(new SharedArrayBuffer(64));  // step, n, next task, helpers done, task, ctx
      const mod = new WebAssembly.Module(m.mt);
      const ex = new WebAssembly.Instance(mod, { env: { memory: MEM, now, parallel_for } }).exports;
      runTask = ex[name + "_web_task"];
      if (!runTask) throw new Error("not a threaded build");
      const STACK = 1 << 20, alloc = ex[name + "_alloc"];
      src = URL.createObjectURL(new Blob([helper], { type: "text/javascript" }));
      await new Promise((resolve, reject) => {
        let up = 0;
        timeout = setTimeout(() => reject(new Error("helper startup timed out")), 10000);
        for (let k = 1; k < m.threads; k++) {
          const w = new Worker(src);
          helpers.push(w);
          w.onerror = w.onmessageerror = e => { e.preventDefault(); reject(e); };
          w.onmessage = () => { if (++up === m.threads - 1) resolve(); };
          w.postMessage({ mod, name, memory: MEM, ctl, top: alloc(STACK) + STACK, tls: alloc(ex.__tls_size.value), spin: SPIN });
        }
      });
      H = helpers.length;
      for (const w of helpers) w.onerror = w.onmessageerror = w.onmessage = null;
      return ex;
    } catch (err) {
      helpers.forEach(w => w.terminate());
      runTask = null;
      console.warn(name + ": using one thread", err);
    } finally {
      clearTimeout(timeout);
      if (src) URL.revokeObjectURL(src);
    }
  }
  const ex = new WebAssembly.Instance(new WebAssembly.Module(m.wasm), { env: { now } }).exports;
  MEM = ex.memory;
  return ex;
}

export async function initialize(wasm, mt, threads) {
  const functions = await instantiate({ wasm, mt, threads }, "tinyasr");
  return { functions, memory: MEM, threads: H + 1 };
}
