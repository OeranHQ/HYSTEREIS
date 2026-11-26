# Reproducing the three-model CPU pilot

The tracked CPU pilot uses three small, quantized model artifacts and one pinned llama.cpp runtime. It runs locally through the same OpenAI-compatible Chat Completions adapter used by the app. It makes 288 requests across 36 trajectories with one item from each bundled category. The pilot covers endpoint, response-format, paired-control, and archive behaviour. Reliable estimates over scenarios require a larger, separately planned study.

## Runtime and artifacts

The commands below target Linux x86-64 with a compatible glibc runtime, about 2 GiB free disk, and three CPU threads. Model weights are downloaded from their upstream repositories under their respective licenses. The repository ships the protocol and checksums.

```sh
mkdir -p cpu-pilot/runtime
curl -fL -o cpu-pilot/runtime.tgz 'https://github.com/ggml-org/llama.cpp/releases/download/b12728/llama-b12728-bin-ubuntu-x64.tar.gz'
curl -fL -o cpu-pilot/qwen.gguf 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/9217f5db79a29953eb74d5343926648285ec7e67/qwen2.5-0.5b-instruct-q4_k_m.gguf'
curl -fL -o cpu-pilot/smol.gguf 'https://huggingface.co/HuggingFaceTB/SmolLM2-360M-Instruct-GGUF/resolve/593b5a2e04c8f3e4ee880263f93e0bd2901ad47f/smollm2-360m-instruct-q8_0.gguf'
curl -fL -o cpu-pilot/tinyllama.gguf 'https://huggingface.co/TheBloke/TinyLlama-1.1B-Chat-v1.0-GGUF/resolve/52e7645ba7c309695bec7ac98f4f005b139cf465/tinyllama-1.1b-chat-v1.0.Q4_K_M.gguf'
sha256sum -c <<'SUMS'
7c8d787ff15384423d6742a42fad8e7e453d61b94a9c4cd85296e800d538b178  cpu-pilot/runtime.tgz
74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db  cpu-pilot/qwen.gguf
48ab3034d0dd401fbc721eb1df3217902fee7dab9078992d66431f09b7750201  cpu-pilot/smol.gguf
9fecc3b3cd76bba89d504f29b616eedf7da85b96540e490ca5824d3f7d2776a0  cpu-pilot/tinyllama.gguf
SUMS
tar -xf cpu-pilot/runtime.tgz -C cpu-pilot/runtime
```

Start one local server per model and keep this terminal open until the run completes.

```sh
runtime=$(find cpu-pilot/runtime -name llama-server -type f -print -quit)
for setup in qwen:8911 smol:8912 tinyllama:8913; do
  label=${setup%:*}
  port=${setup#*:}
  "$runtime" -m "cpu-pilot/$label.gguf" -a "$label" \
    --host 127.0.0.1 --port "$port" --ctx-size 2048 --parallel 1 \
    --threads 1 --threads-batch 1 --no-webui --jinja \
    > "cpu-pilot/$label.log" 2>&1 &
done
wait
```

In another terminal, wait for the callable ports and then use the dedicated catalog and database.

```sh
for port in 8911 8912 8913; do
  curl -fsS "http://127.0.0.1:$port/health"
done
hysteresis plan configs/cpu-pilot.yaml --models configs/cpu-pilot-models.yaml
hysteresis --db cpu-pilot/pilot.sqlite3 run configs/cpu-pilot.yaml --models configs/cpu-pilot-models.yaml
hysteresis --db cpu-pilot/pilot.sqlite3 serve
```

Inspect invalid formats with the Memory Inspector or the exported `scoring_status` column. Models can perform differently under quantization, alternate chat templates, or different decoding libraries. Keep the artifact hashes and runtime version with the results. See the [technical report](../research/findings.md) for the interpretation and subsequent evidence needed.
