# iPhone inference memory testing

PocketPal pins llama.rn 0.13.0-rc.11, which vendors llama.cpp b12292. The Podfile compiles it from source. Keep the pin for baseline comparisons. A newer backend should be evaluated as a separate change against the same model files and prompts. Compare its Metal Flash Attention support for quantized K and V, its model mapping and buffer ownership, and its SWA and recurrent-state allocation logs before attributing savings to an upgrade.

## Profiles

In Settings, enable **Memory capacity profile** and reload the local model. Turn it off and reload to restore the saved inference settings. Choose the context length independently for each run.

| Device        | K / V cache | Batch cap | Microbatch cap |
| ------------- | ----------- | --------: | -------------: |
| iPhone 12     | Q4_0 / Q4_0 |       128 |             64 |
| iPhone 14 Pro | Q8_0 / Q4_0 |       256 |            128 |

The profile caps the SWA checkpoint budget at 32 MiB on A14 and 64 MiB on A16. A smaller budget can cause more prompt recomputation when reusing a prefix. Both profiles request Flash Attention, enable mmap, disable mlock and extra weight buffer types, and skip the vision projector and speculative decoder. Smaller microbatches target prompt-processing scratch allocations and can slow prefill. Mapping lets the OS reclaim clean file-backed pages where the backend can use the mapping directly. Disabling extra buffer types trades repacking opportunities for lower potential copy overhead. Quantized KV can affect long-context quality and requires a compatible Flash Attention path. Disable the profile and reload if a model or backend rejects the configuration, or if the workload requires vision.

For a model with 32 attention layers, eight KV heads, and 128 elements per K and V head at 32,768 tokens, the unpadded KV payload is 4 GiB in FP16, 1.625 GiB in Q8_0/Q4_0, and 1.125 GiB in Q4_0/Q4_0. These are calculated payload sizes. Model weights, runtime graphs, padding, recurrent state, checkpoints and Metal allocations contribute to the actual footprint. The estimator uses KV heads for GQA, separates local and global layers for recognized Gemma 2 and Gemma 3 scalar patterns, and budgets FP32 recurrent state separately for recognized non-MTP Qwen3.5 and Qwen3-Next layouts. Unknown and older metadata use the full-context estimate. Compare estimates against allocator logs before treating them as a load budget.

The profile is a text-only model load configuration. React Native and the local API server still run normally. A separate API-only launch would need measurements of the retained UI and speech resources and a lifecycle design compatible with iOS foreground requirements.

## Device matrix

Use GGUF files around 3.0, 3.25, 3.5, 3.75 and 4.0 GB. Record the exact byte size, quantization, model hash, architecture, device, iOS version, signing method and commit. Try 8,192, 16,384, 24,576 and 32,768 tokens with the profile off and on, starting at the smallest configuration. Include the existing 24,000-token configuration as a reference. Restart the app for each comparison because the footprint peak is process-lifetime.

The chat memory graph uses iOS process footprint against the current footprint plus allocation headroom. Tap it to see footprint, resident memory, and available allocation headroom alongside the model and inference buffer estimate. The estimate uses the loaded context settings and can include mapped weights that are absent from the current footprint. These numbers overlap and should be read individually.

Enable **Record inference memory** before loading. Use **Share memory snapshots** to export the last 64 records, including load and API boundaries, measured headroom, process footprint, lifetime peak, thermal state, Metal allocation samples and available backend API timings. Thermal values 0–3 mean nominal, fair, serious and critical. Metal allocations can overlap system footprint accounting. Treat load duration as native context initialization time and API elapsed time as request duration. Use the backend prompt and generation rates for inference throughput.

Send the same streaming and non-streaming requests to the local OpenAI-compatible API. For each context, use a prompt near the limit with enough space for fixed-length generation. Repeat cold loads, test prompt reuse, score structured tool arguments and coding outputs with fixed prompts, and run a sustained request loop to observe thermal changes, truncation, errors and process termination. Capture the iOS jetsam report after a termination where available. For transient Metal allocation peaks and actual per-cache bytes, capture Instruments Metal allocations and llama.cpp allocator logs from a matching native build.

## SideStore

The SideStore workflow builds the triggering fork commit and uploads the unsigned IPA, its SHA-256 hash and commit identifier. After SideStore re-signs it, inspect the signature of the exact re-signed app on macOS with `codesign -d --entitlements :- Payload/PocketPal.app`. Check both `com.apple.developer.kernel.increased-memory-limit` and `com.apple.developer.kernel.extended-virtual-addressing` in the output. If the re-signed bundle contains an embedded provisioning profile, decode it with `security cms -D -i Payload/PocketPal.app/embedded.mobileprovision` and inspect its Entitlements dictionary too. Record on-device headroom independently. The source entitlement file and unsigned artifact do not establish the capabilities of the installed build.

[llama.rn release](https://github.com/mybigday/llama.rn/releases/tag/v0.13.0-rc.11) · [Apple process headroom API](https://developer.apple.com/documentation/os/os_proc_available_memory) · [Apple memory entitlements](https://developer.apple.com/documentation/BundleResources/Entitlements)

## Quantization files and planned speculative decoding

The Hugging Face download prompt can save a published iMatrix alongside a model download. It is kept as a separate calibration artifact under the app's Documents/imatrix directory. Use **Export iMatrix** on the downloaded model’s Hugging Face file card to save or share that calibration file. PocketPal uses the quantized model GGUF for inference.

DSpark support is planned and deferred. The bundled llama.cpp has DSpark, but PocketPal's llama.rn binding and context setup currently expose MTP. DSpark needs native integration, compatible draft pairing and iPhone benchmarks that compare generation speed against added memory and thermal cost. Keep it opt-in for models with enough allocation headroom.
