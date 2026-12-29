// Five seconds of mono 16 kHz PCM. Only complete blocks go to disk.
const SAMPLES = 5 * 16_000;
const RECORD_BYTES = SAMPLES * 4 + 16; // Float32 samples plus the GCM authentication tag
const filename = (id: string) => 'local-speech-replay-' + id;

// Sync access handles are worker-only and missing from the DOM TypeScript library.
interface AccessHandle {
  write(bytes: Uint8Array, options: {at: number}): number;
  read(bytes: Uint8Array, options: {at: number}): number;
  close(): void;
}

// A fresh key per recording makes the block number a unique nonce for this key.
function algorithm(block: number) {
  const iv = new Uint8Array(12);
  new DataView(iv.buffer).setUint32(8, block);
  return {name: 'AES-GCM', iv};
}

/** Also usable from the main thread if a worker is terminated during recording. */
export async function removeReplay(id: string): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const root = await navigator.storage.getDirectory();
      await root.removeEntry(filename(id));
      return true;
    } catch (error) {
      if ((error as Error).name === 'NotFoundError') return true;
      // Termination can briefly leave the handle locked.
      if ((error as Error).name !== 'NoModificationAllowedError') break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  return false;
}

/** Called serially by the recognition worker. The encryption key never leaves it. */
export class ReplayBuffer {
  private readonly id: string;
  private blocks: Float32Array<ArrayBuffer>[] = [];
  private filled = 0;
  private stored = 0;
  private disk?: {handle: AccessHandle; key: CryptoKey};

  constructor(id: string) { this.id = id; }

  get samples(): number {
    return this.blocks.length ? (this.stored + this.blocks.length - 1) * SAMPLES + this.filled : 0;
  }

  private async open() {
    try {
      const root = await navigator.storage.getDirectory();
      const key = await crypto.subtle.generateKey({name:'AES-GCM', length:256}, false, ['encrypt', 'decrypt']);
      const file = await root.getFileHandle(filename(this.id), {create:true});
      const handle = await (file as FileSystemFileHandle & {createSyncAccessHandle(): Promise<AccessHandle>})
        .createSyncAccessHandle();
      this.disk = {handle, key};
    } catch {
      // Private browsing or a missing worker API. Stay in RAM for up to two minutes.
      await removeReplay(this.id);
    }
  }

  async append(pcm: Float32Array): Promise<void> {
    try {
      while (pcm.length) {
        if (!this.blocks.length || this.filled === SAMPLES) {
          if (this.blocks.length === 6 && !this.disk) await this.open();
          if (this.disk) {
            const {key, handle} = this.disk;
            for (const block of this.blocks) {
              const record = new Uint8Array(await crypto.subtle.encrypt(algorithm(this.stored), key, block));
              if (handle.write(record, {at:this.stored * RECORD_BYTES}) !== RECORD_BYTES)
                throw new Error('Incomplete second-pass audio write');
              this.stored++;
            }
            this.blocks = [];
          }
          if (this.blocks.length >= 24) throw new Error('Second-pass audio storage unavailable');
          this.blocks.push(new Float32Array(SAMPLES));
          this.filled = 0;
        }
        const n = Math.min(SAMPLES - this.filled, pcm.length);
        this.blocks[this.blocks.length - 1].set(pcm.subarray(0, n), this.filled);
        this.filled += n;
        pcm = pcm.subarray(n);
      }
    } catch (error) {
      await this.clear();
      throw error;
    }
  }

  async *chunks(): AsyncGenerator<Float32Array> {
    if (this.disk) {
      const {key, handle} = this.disk;
      const record = new Uint8Array(RECORD_BYTES);
      for (let i = 0; i < this.stored; i++) {
        if (handle.read(record, {at:i * RECORD_BYTES}) !== RECORD_BYTES)
          throw new Error('Incomplete second-pass audio read');
        yield new Float32Array(await crypto.subtle.decrypt(algorithm(i), key, record));
      }
    }
    for (const block of this.blocks) {
      yield block === this.blocks.at(-1) ? block.subarray(0, this.filled) : block;
    }
  }

  async clear(): Promise<void> {
    this.blocks = [];
    this.filled = this.stored = 0;
    const disk = this.disk;
    this.disk = undefined;
    if (disk) {
      try { disk.handle.close(); } catch {}
      if (!await removeReplay(this.id)) throw new Error('Temporary file cleanup failed');
    }
  }
}
