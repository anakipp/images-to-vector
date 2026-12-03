// Rebuilds the VTracer WebAssembly module and copies it into src/wasm/.
// Needs Rust with the wasm32 target: `rustup target add wasm32-unknown-unknown`.
import { execSync } from 'node:child_process'
import { copyFileSync } from 'node:fs'

execSync('cargo build --release --target wasm32-unknown-unknown', {
  cwd: 'tracer-wasm',
  stdio: 'inherit',
})
copyFileSync(
  'tracer-wasm/target/wasm32-unknown-unknown/release/tracer_wasm.wasm',
  'src/wasm/tracer.wasm',
)
console.log('Copied tracer.wasm to src/wasm/')
