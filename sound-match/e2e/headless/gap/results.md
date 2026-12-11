# Gap: the worker on WebGPU against the Python prediction

Largest absolute difference against (c) onnxruntime CPU on the same feeds. The `events` limit is 1e-05; **bold** is over it.

## Four ways

| sample | steps | state (a) worker WebGPU | state (b) worker WASM | state (d) torch CPU | events (a) | events (b) | events (d) | events (a) against (b) | integer columns equal | a, b fed the same |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| noise-burst | 5 | 2.7e-02 | 2.7e-06 | 1.3e-06 | **5.4e-02** | 1.4e-06 | 1.4e-06 | **5.4e-02** | yes | yes |
| noise-burst | 20 | 1.4e-02 | 2.2e-06 | 1.5e-06 | **2.8e-02** | 2.9e-06 | 1.4e-06 | **2.8e-02** | yes | yes |
| noise-burst | 200 | 1.2e-02 | 1.8e-06 | 1.3e-06 | **2.4e-02** | 2.3e-06 | 1.1e-06 | **2.4e-02** | yes | yes |
| sine-220 | 5 | 6.0e-05 | 1.2e-05 | 6.0e-05 | **3.0e-05** | 6.0e-06 | **3.0e-05** | **3.4e-05** | yes | yes |
| sine-220 | 20 | 5.8e-05 | 1.3e-05 | 5.8e-05 | **2.9e-05** | 6.7e-06 | **2.9e-05** | **3.6e-05** | yes | yes |
| sine-220 | 200 | 5.7e-05 | 1.3e-05 | 5.7e-05 | **2.8e-05** | 6.6e-06 | **2.9e-05** | **3.5e-05** | yes | yes |
| surge-draw-1001 | 5 | 1.7e-04 | 8.3e-07 | 2.8e-06 | **8.3e-05** | 1.0e-06 | 5.6e-06 | **8.3e-05** | yes | yes |
| surge-draw-1001 | 20 | 1.8e-04 | 1.3e-06 | 1.0e-06 | **9.2e-05** | 2.5e-06 | 2.0e-06 | **9.2e-05** | yes | yes |
| surge-draw-1001 | 200 | 1.9e-04 | 1.2e-06 | 1.0e-06 | **9.5e-05** | 2.5e-06 | 1.8e-06 | **9.5e-05** | yes | yes |
| surge-draw-1004 | 5 | 1.0e-05 | 7.3e-06 | 1.8e-05 | 4.0e-06 | 2.8e-06 | 6.8e-06 | 1.1e-06 | yes | yes |
| surge-draw-1004 | 20 | 1.0e-05 | 7.5e-06 | 1.8e-05 | 4.0e-06 | 2.9e-06 | 6.8e-06 | 2.5e-06 | yes | yes |
| surge-draw-1004 | 200 | 1.1e-05 | 7.5e-06 | 1.8e-05 | 4.1e-06 | 2.9e-06 | 6.9e-06 | 1.2e-06 | yes | yes |
| surge-draw-1005 | 5 | 8.6e-03 | 1.9e-06 | 5.7e-06 | **4.5e-03** | 9.4e-07 | 2.9e-06 | **4.5e-03** | yes | yes |
| surge-draw-1005 | 20 | 8.4e-03 | 2.1e-06 | 4.8e-06 | **7.2e-03** | 1.7e-06 | 7.3e-06 | **7.2e-03** | yes | yes |
| surge-draw-1005 | 200 | 8.6e-03 | 1.8e-06 | 2.7e-06 | **9.3e-03** | 1.5e-06 | 5.4e-06 | **9.3e-03** | yes | yes |
| surge-draw-1006 | 5 | 1.3e-02 | 1.1e-06 | 1.5e-06 | **6.6e-03** | 5.1e-07 | 5.7e-07 | **6.6e-03** | yes | yes |
| surge-draw-1006 | 20 | 8.4e-03 | 1.2e-06 | 1.3e-06 | **4.2e-03** | 5.4e-07 | 8.3e-07 | **4.2e-03** | yes | yes |
| surge-draw-1006 | 200 | 8.3e-03 | 1.0e-06 | 1.2e-06 | **4.2e-03** | 5.1e-07 | 6.2e-07 | **4.2e-03** | yes | yes |

## Before the solver: the two tensors its loop reads

The probe graph is solve.onnx with more outputs, under the studio's onnxruntime-web. `= worker` is its state against the worker's own.

| sample | steps | WebGPU = worker | WebGPU content conditioning | WebGPU sketch tokens | WASM = worker | WASM content conditioning | WASM sketch tokens |
| --- | --- | --- | --- | --- | --- | --- | --- |
| noise-burst | 5 | 0.0e+00 | 5.2e-06 | 9.3e-02 | 0.0e+00 | 4.2e-06 | 1.1e-05 |
| noise-burst | 20 | 0.0e+00 | 5.2e-06 | 9.3e-02 | 0.0e+00 | 4.2e-06 | 1.1e-05 |
| noise-burst | 200 | 0.0e+00 | 5.2e-06 | 9.3e-02 | not run | not run | not run |
| sine-220 | 5 | 0.0e+00 | 1.8e-05 | 1.7e-04 | 0.0e+00 | 7.3e-06 | 4.7e-05 |
| sine-220 | 20 | 0.0e+00 | 1.8e-05 | 1.7e-04 | 0.0e+00 | 7.3e-06 | 4.7e-05 |
| sine-220 | 200 | 0.0e+00 | 1.8e-05 | 1.7e-04 | not run | not run | not run |
| surge-draw-1001 | 5 | 0.0e+00 | 4.3e-06 | 1.3e-03 | 0.0e+00 | 3.5e-06 | 6.7e-06 |
| surge-draw-1001 | 20 | 0.0e+00 | 4.3e-06 | 1.3e-03 | 0.0e+00 | 3.5e-06 | 6.7e-06 |
| surge-draw-1001 | 200 | 0.0e+00 | 4.3e-06 | 1.3e-03 | not run | not run | not run |
| surge-draw-1004 | 5 | 0.0e+00 | 1.0e-05 | 4.3e-05 | 0.0e+00 | 8.5e-06 | 7.9e-06 |
| surge-draw-1004 | 20 | 0.0e+00 | 1.0e-05 | 4.3e-05 | 0.0e+00 | 8.5e-06 | 7.9e-06 |
| surge-draw-1004 | 200 | 0.0e+00 | 1.0e-05 | 4.3e-05 | not run | not run | not run |
| surge-draw-1005 | 5 | 0.0e+00 | 7.4e-06 | 2.7e-01 | 0.0e+00 | 5.5e-06 | 3.8e-05 |
| surge-draw-1005 | 20 | 0.0e+00 | 7.4e-06 | 2.7e-01 | 0.0e+00 | 5.5e-06 | 3.8e-05 |
| surge-draw-1005 | 200 | 0.0e+00 | 7.4e-06 | 2.7e-01 | not run | not run | not run |
| surge-draw-1006 | 5 | 0.0e+00 | 6.0e-06 | 2.8e-01 | 0.0e+00 | 5.8e-06 | 4.1e-06 |
| surge-draw-1006 | 20 | 0.0e+00 | 6.0e-06 | 2.8e-01 | 0.0e+00 | 5.8e-06 | 4.1e-06 |
| surge-draw-1006 | 200 | 0.0e+00 | 6.0e-06 | 2.8e-01 | not run | not run | not run |

## Along the solver: the state after step k against (c)'s

| sample | steps | side | k=1 | k=2 | k=5 | k=10 | k=20 | k=50 | k=100 | k=200 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| noise-burst | 5 | webgpu | 3.0e-03 | 6.7e-03 | 2.7e-02 |  |  |  |  |  |
| noise-burst | 5 | wasm | 7.7e-07 | 1.2e-06 | 2.7e-06 |  |  |  |  |  |
| noise-burst | 5 | torch | 6.6e-07 | 8.3e-07 | 1.2e-06 |  |  |  |  |  |
| noise-burst | 20 | webgpu | 7.6e-04 | 1.6e-03 | 4.2e-03 | 9.7e-03 | 1.4e-02 |  |  |  |
| noise-burst | 20 | wasm | 1.8e-07 | 3.0e-07 | 4.8e-07 | 9.8e-07 | 2.2e-06 |  |  |  |
| noise-burst | 20 | torch | 1.8e-07 | 2.4e-07 | 3.6e-07 | 7.7e-07 | 1.5e-06 |  |  |  |
| noise-burst | 200 | webgpu | 7.6e-05 | 1.5e-04 | 3.8e-04 | 7.8e-04 | 1.6e-03 | 4.3e-03 | 1.0e-02 | 1.2e-02 |
| sine-220 | 5 | webgpu | 1.2e-05 | 2.5e-05 | 6.0e-05 |  |  |  |  |  |
| sine-220 | 5 | wasm | 3.0e-06 | 6.0e-06 | 1.2e-05 |  |  |  |  |  |
| sine-220 | 5 | torch | 1.2e-05 | 2.5e-05 | 6.0e-05 |  |  |  |  |  |
| sine-220 | 20 | webgpu | 2.9e-06 | 5.8e-06 | 1.5e-05 | 3.4e-05 | 5.8e-05 |  |  |  |
| sine-220 | 20 | wasm | 7.6e-07 | 1.6e-06 | 3.8e-06 | 7.9e-06 | 1.3e-05 |  |  |  |
| sine-220 | 20 | torch | 2.9e-06 | 5.9e-06 | 1.6e-05 | 3.4e-05 | 5.8e-05 |  |  |  |
| sine-220 | 200 | webgpu | 2.9e-07 | 5.8e-07 | 1.5e-06 | 2.9e-06 | 5.9e-06 | 1.5e-05 | 3.5e-05 | 5.7e-05 |
| surge-draw-1001 | 5 | webgpu | 6.1e-05 | 1.0e-04 | 1.7e-04 |  |  |  |  |  |
| surge-draw-1001 | 5 | wasm | 7.2e-07 | 1.3e-06 | 8.3e-07 |  |  |  |  |  |
| surge-draw-1001 | 5 | torch | 7.2e-07 | 7.9e-07 | 2.8e-06 |  |  |  |  |  |
| surge-draw-1001 | 20 | webgpu | 1.5e-05 | 3.0e-05 | 6.7e-05 | 1.0e-04 | 1.8e-04 |  |  |  |
| surge-draw-1001 | 20 | wasm | 2.4e-07 | 2.4e-07 | 5.4e-07 | 1.2e-06 | 1.3e-06 |  |  |  |
| surge-draw-1001 | 20 | torch | 1.8e-07 | 3.6e-07 | 6.0e-07 | 9.6e-07 | 1.3e-06 |  |  |  |
| surge-draw-1001 | 200 | webgpu | 1.5e-06 | 3.1e-06 | 7.7e-06 | 1.5e-05 | 2.9e-05 | 6.5e-05 | 1.0e-04 | 1.9e-04 |
| surge-draw-1004 | 5 | webgpu | 3.1e-06 | 6.1e-06 | 1.0e-05 |  |  |  |  |  |
| surge-draw-1004 | 5 | wasm | 2.6e-06 | 5.3e-06 | 7.3e-06 |  |  |  |  |  |
| surge-draw-1004 | 5 | torch | 5.1e-06 | 1.1e-05 | 1.7e-05 |  |  |  |  |  |
| surge-draw-1004 | 20 | webgpu | 7.2e-07 | 1.5e-06 | 3.8e-06 | 6.2e-06 | 1.0e-05 |  |  |  |
| surge-draw-1004 | 20 | wasm | 6.0e-07 | 1.2e-06 | 3.2e-06 | 5.3e-06 | 7.5e-06 |  |  |  |
| surge-draw-1004 | 20 | torch | 1.2e-06 | 2.5e-06 | 6.6e-06 | 1.1e-05 | 1.8e-05 |  |  |  |
| surge-draw-1004 | 200 | webgpu | 6.0e-08 | 1.2e-07 | 2.4e-07 | 7.2e-07 | 1.4e-06 | 3.7e-06 | 5.5e-06 | 1.1e-05 |
| surge-draw-1005 | 5 | webgpu | 3.8e-03 | 6.8e-03 | 8.6e-03 |  |  |  |  |  |
| surge-draw-1005 | 5 | wasm | 9.5e-07 | 1.9e-06 | 1.9e-06 |  |  |  |  |  |
| surge-draw-1005 | 5 | torch | 1.3e-06 | 2.5e-06 | 5.5e-06 |  |  |  |  |  |
| surge-draw-1005 | 20 | webgpu | 9.4e-04 | 1.8e-03 | 4.3e-03 | 7.0e-03 | 8.4e-03 |  |  |  |
| surge-draw-1005 | 20 | wasm | 1.8e-07 | 4.2e-07 | 8.9e-07 | 1.8e-06 | 2.1e-06 |  |  |  |
| surge-draw-1005 | 20 | torch | 3.0e-07 | 7.2e-07 | 1.7e-06 | 3.0e-06 | 4.7e-06 |  |  |  |
| surge-draw-1005 | 200 | webgpu | 9.4e-05 | 1.9e-04 | 4.7e-04 | 9.3e-04 | 1.8e-03 | 4.2e-03 | 6.8e-03 | 8.6e-03 |
| surge-draw-1006 | 5 | webgpu | 2.7e-03 | 5.1e-03 | 1.3e-02 |  |  |  |  |  |
| surge-draw-1006 | 5 | wasm | 3.6e-07 | 6.0e-07 | 1.1e-06 |  |  |  |  |  |
| surge-draw-1006 | 5 | torch | 9.5e-07 | 1.8e-06 | 1.8e-06 |  |  |  |  |  |
| surge-draw-1006 | 20 | webgpu | 6.7e-04 | 1.3e-03 | 3.2e-03 | 6.8e-03 | 8.4e-03 |  |  |  |
| surge-draw-1006 | 20 | wasm | 1.2e-07 | 2.4e-07 | 4.8e-07 | 9.5e-07 | 1.2e-06 |  |  |  |
| surge-draw-1006 | 20 | torch | 2.4e-07 | 2.4e-07 | 4.8e-07 | 8.9e-07 | 1.3e-06 |  |  |  |
| surge-draw-1006 | 200 | webgpu | 6.7e-05 | 1.3e-04 | 3.3e-04 | 6.6e-04 | 1.3e-03 | 3.2e-03 | 6.9e-03 | 8.3e-03 |

## In rendered audio

Each side's events rendered by the trusted renderer at clock seed 0, against (c)'s rendered the same way. torch is the floor: Surge turns an event difference of 1e-6 into this much.

| sample | steps | side | events against (c) | largest sample difference | third-octave profile, dB | level, RMS ratio - 1 |
| --- | --- | --- | --- | --- | --- | --- |
| noise-burst | 5 | webgpu | 5.4e-02 | 2.15e-02 | 0.058 | 1.36e-03 |
| noise-burst | 5 | wasm | 1.4e-06 | 1.08e-03 | 0.000 | 8.35e-07 |
| noise-burst | 5 | torch | 1.4e-06 | 1.08e-03 | 0.000 | 7.58e-07 |
| noise-burst | 20 | webgpu | 2.8e-02 | 4.34e-01 | 0.067 | 4.65e-04 |
| noise-burst | 20 | wasm | 2.9e-06 | 6.76e-06 | 0.000 | 7.36e-07 |
| noise-burst | 20 | torch | 1.4e-06 | 3.36e-06 | 0.000 | 9.32e-07 |
| noise-burst | 200 | webgpu | 2.4e-02 | 3.32e-02 | 0.060 | 1.98e-04 |
| noise-burst | 200 | wasm | 2.3e-06 | 1.70e-06 | 0.000 | 4.31e-07 |
| noise-burst | 200 | torch | 1.1e-06 | 5.59e-07 | 0.000 | 2.55e-08 |
| sine-220 | 5 | webgpu | 3.0e-05 | 7.15e-04 | 0.055 | 8.02e-06 |
| sine-220 | 5 | wasm | 6.0e-06 | 2.19e-04 | 0.025 | 1.60e-05 |
| sine-220 | 5 | torch | 3.0e-05 | 7.44e-04 | 0.055 | 3.34e-06 |
| sine-220 | 20 | webgpu | 2.9e-05 | 3.91e-04 | 0.012 | 1.76e-05 |
| sine-220 | 20 | wasm | 6.7e-06 | 1.21e-04 | 0.012 | 5.59e-06 |
| sine-220 | 20 | torch | 2.9e-05 | 3.17e-04 | 0.013 | 1.76e-05 |
| sine-220 | 200 | webgpu | 2.8e-05 | 2.47e-04 | 0.005 | 1.59e-05 |
| sine-220 | 200 | wasm | 6.6e-06 | 1.68e-04 | 0.002 | 7.85e-06 |
| sine-220 | 200 | torch | 2.9e-05 | 2.49e-04 | 0.005 | 6.36e-06 |
| surge-draw-1001 | 5 | webgpu | 8.3e-05 | 2.12e-05 | 0.001 | 1.03e-04 |
| surge-draw-1001 | 5 | wasm | 1.0e-06 | 2.89e-07 | 0.000 | 3.99e-06 |
| surge-draw-1001 | 5 | torch | 5.6e-06 | 8.81e-07 | 0.000 | 7.14e-06 |
| surge-draw-1001 | 20 | webgpu | 9.2e-05 | 2.24e-05 | 0.001 | 3.77e-04 |
| surge-draw-1001 | 20 | wasm | 2.5e-06 | 4.55e-06 | 0.000 | 6.29e-06 |
| surge-draw-1001 | 20 | torch | 2.0e-06 | 2.52e-07 | 0.000 | 2.79e-06 |
| surge-draw-1001 | 200 | webgpu | 9.5e-05 | 2.78e-05 | 0.002 | 3.35e-04 |
| surge-draw-1001 | 200 | wasm | 2.5e-06 | 3.87e-07 | 0.000 | 1.20e-06 |
| surge-draw-1001 | 200 | torch | 1.8e-06 | 1.30e-05 | 0.000 | 1.22e-05 |
| surge-draw-1004 | 5 | webgpu | 4.0e-06 | 1.43e-05 | 0.001 | 1.24e-05 |
| surge-draw-1004 | 5 | wasm | 2.8e-06 | 1.47e-05 | 0.001 | 2.11e-05 |
| surge-draw-1004 | 5 | torch | 6.8e-06 | 3.53e-05 | 0.000 | 1.55e-04 |
| surge-draw-1004 | 20 | webgpu | 4.0e-06 | 1.63e-05 | 0.001 | 1.65e-05 |
| surge-draw-1004 | 20 | wasm | 2.9e-06 | 1.50e-05 | 0.001 | 4.31e-05 |
| surge-draw-1004 | 20 | torch | 6.8e-06 | 1.97e-05 | 0.001 | 7.20e-05 |
| surge-draw-1004 | 200 | webgpu | 4.1e-06 | 1.12e-05 | 0.001 | 8.65e-06 |
| surge-draw-1004 | 200 | wasm | 2.9e-06 | 9.95e-06 | 0.001 | 8.02e-06 |
| surge-draw-1004 | 200 | torch | 6.9e-06 | 1.83e-05 | 0.001 | 1.25e-06 |
| surge-draw-1005 | 5 | webgpu | 4.5e-03 | 1.76e-02 | 0.094 | 3.00e-03 |
| surge-draw-1005 | 5 | wasm | 9.4e-07 | 2.48e-06 | 0.000 | 1.83e-05 |
| surge-draw-1005 | 5 | torch | 2.9e-06 | 2.51e-06 | 0.000 | 2.44e-05 |
| surge-draw-1005 | 20 | webgpu | 7.2e-03 | 2.51e-02 | 0.227 | 5.07e-03 |
| surge-draw-1005 | 20 | wasm | 1.7e-06 | 1.33e-07 | 0.000 | 1.96e-06 |
| surge-draw-1005 | 20 | torch | 7.3e-06 | 4.27e-07 | 0.000 | 1.63e-05 |
| surge-draw-1005 | 200 | webgpu | 9.3e-03 | 7.56e-04 | 0.294 | 1.48e-02 |
| surge-draw-1005 | 200 | wasm | 1.5e-06 | 9.14e-08 | 0.000 | 5.38e-08 |
| surge-draw-1005 | 200 | torch | 5.4e-06 | 8.67e-06 | 0.000 | 1.07e-04 |
| surge-draw-1006 | 5 | webgpu | 6.6e-03 | 1.02e-01 | 0.418 | 8.69e-03 |
| surge-draw-1006 | 5 | wasm | 5.1e-07 | 4.05e-05 | 0.000 | 2.00e-06 |
| surge-draw-1006 | 5 | torch | 5.7e-07 | 4.33e-05 | 0.001 | 1.31e-06 |
| surge-draw-1006 | 20 | webgpu | 4.2e-03 | 8.56e-02 | 0.318 | 7.20e-03 |
| surge-draw-1006 | 20 | wasm | 5.4e-07 | 3.27e-06 | 0.000 | 9.25e-07 |
| surge-draw-1006 | 20 | torch | 8.3e-07 | 3.01e-04 | 0.000 | 1.56e-06 |
| surge-draw-1006 | 200 | webgpu | 4.2e-03 | 8.19e-02 | 0.227 | 3.06e-03 |
| surge-draw-1006 | 200 | wasm | 5.1e-07 | 9.65e-05 | 0.000 | 4.95e-06 |
| surge-draw-1006 | 200 | torch | 6.2e-07 | 1.90e-04 | 0.000 | 5.44e-07 |

## Where the sketch front end first differs (5 steps, WebGPU against CPU)

### noise-burst

| tensor | shape | largest difference | largest value (CPU) | NaN on WebGPU | NaN on CPU |
| --- | --- | --- | --- | --- | --- |
| mean | 1x176400 | 0.0e+00 | 9.8e-01 | 0 | 0 |
| conv1d_1 | 1x160x401 | 6.0e-08 | 6.1e-01 | 0 | 0 |
| conv1d_2 | 1x1026x401 | 9.5e-06 | 8.5e+00 | 0 | 0 |
| mul_2 | 1x513x401 | 5.0e-04 | 1.0e+02 | 0 | 0 |
| amax_2 | scalar | 3.8e-06 | 1.9e+01 | 0 | 0 |
| maximum_1 | 1x513x401 | 3.3e-04 | 6.1e+01 | 0 | 0 |
| clamp_min_3 | 1x513x401 | 3.3e-04 | 1.0e+02 | 0 | 0 |
| mean_1 | 1x1x401 | 6.1e-05 | 8.2e+01 | 0 | 0 |
| sub_5 | 1x1x401 | 7.2e-07 | 8.0e-01 | 0 | 0 |
| conv1d_3 | 1x1104x401 | 2.7e-05 | 2.2e+01 | 0 | 0 |
| sqrt | 1x552x401 | 2.7e-05 | 2.2e+01 | 0 | 0 |
| sum_1 | 1x401 | 1.8e+01 | 3.7e+07 | 0 | 0 |
| sum_2 | 1x401 | 2.2e-03 | 3.3e+03 | 0 | 0 |
| div_2 | 1x401 | 1.5e-02 | 1.2e+04 | 0 | 0 |
| where | 1x401 | 1.5e-02 | 1.2e+04 | 0 | 0 |
| sub_6 | 1x401 | 3.6e-07 | 9.8e-01 | 0 | 0 |
| cat_1 | 1x2x401 | 7.2e-07 | 9.8e-01 | 0 | 0 |
| conv1d_4 | 1x502x401 | 3.1e-08 | 3.0e-02 | 0 | 0 |
| mul_9 | 1x251x401 | 1.7e-04 | 3.2e+01 | 0 | 0 |
| layer_norm_16 | 401x1x219 | 7.1e-01 | 1.2e+01 | 35916 | 0 |
| leaky_relu_6 | 401x3x219 | 7.8e+01 | 8.0e+02 | 107748 | 0 |
| conv1d_12 | 401x1x384 | 7.7e+01 | 1.1e+03 | 62976 | 0 |
| softmax | 401x384 | 1.0e+00 | 1.0e+00 | 0 | 0 |
| stack_1 | 1x384x32 | 1.0e+00 | 1.0e+00 | 0 | 0 |
| where_1 | 1x384x32 | 1.0e+00 | 1.0e+00 | 0 | 0 |
| stack_2 | 1x2x32 | 4.2e-07 | 9.7e-01 | 0 | 0 |
| cat_2 | 1x386x32 | 1.0e+00 | 1.0e+00 | 0 | 0 |
| where_4 | 1x386x32 | 1.0e+00 | 1.0e+00 | 0 | 0 |
| linear_33 | 1x32x512 | 1.0e-07 | 2.1e-01 | 0 | 0 |
| linear_34 | 1x32x512 | 6.0e-08 | 3.3e-01 | 0 | 0 |
| add_25 | 1x32x512 | 2.4e-07 | 1.3e+00 | 0 | 0 |
| linear_35 | 1x32x512 | 9.3e-02 | 1.5e+00 | 0 | 0 |

### sine-220

| tensor | shape | largest difference | largest value (CPU) | NaN on WebGPU | NaN on CPU |
| --- | --- | --- | --- | --- | --- |
| mean | 1x176400 | 0.0e+00 | 5.0e-01 | 0 | 0 |
| conv1d_1 | 1x160x401 | 1.2e-07 | 5.0e-01 | 0 | 0 |
| conv1d_2 | 1x1026x401 | 1.1e-04 | 1.3e+02 | 0 | 0 |
| mul_2 | 1x513x401 | 8.1e-01 | 1.0e+02 | 0 | 0 |
| amax_2 | scalar | 0.0e+00 | 4.2e+01 | 0 | 0 |
| maximum_1 | 1x513x401 | 3.8e-03 | 4.2e+01 | 0 | 0 |
| clamp_min_3 | 1x513x401 | 3.8e-03 | 1.0e+02 | 0 | 0 |
| mean_1 | 1x1x401 | 2.7e-05 | 5.8e+01 | 0 | 0 |
| sub_5 | 1x1x401 | 3.0e-07 | 5.4e-01 | 0 | 0 |
| conv1d_3 | 1x1104x401 | 1.8e-04 | 1.2e+02 | 0 | 0 |
| sqrt | 1x552x401 | 1.4e-04 | 1.2e+02 | 0 | 0 |
| sum_1 | 1x401 | 3.1e-01 | 4.2e+05 | 0 | 0 |
| sum_2 | 1x401 | 4.0e-04 | 3.4e+02 | 0 | 0 |
| div_2 | 1x401 | 1.8e-03 | 2.5e+03 | 149 | 149 |
| where | 1x401 | 1.8e-03 | 2.5e+03 | 0 | 0 |
| sub_6 | 1x401 | 6.0e-07 | 1.0e+00 | 0 | 0 |
| cat_1 | 1x2x401 | 6.0e-07 | 1.0e+00 | 0 | 0 |
| conv1d_4 | 1x502x401 | 4.2e-07 | 2.5e-01 | 0 | 0 |
| mul_9 | 1x251x401 | 1.9e-01 | 3.2e+01 | 0 | 0 |
| layer_norm_16 | 401x1x219 | 2.4e-02 | 4.0e+00 | 31536 | 0 |
| leaky_relu_6 | 401x3x219 | 2.6e-01 | 3.5e+02 | 94608 | 0 |
| conv1d_12 | 401x1x384 | 1.6e-01 | 6.4e+02 | 55296 | 0 |
| softmax | 401x384 | 8.7e-02 | 1.0e+00 | 0 | 0 |
| stack_1 | 1x384x32 | 8.7e-02 | 1.0e+00 | 0 | 0 |
| where_1 | 1x384x32 | 1.5e-03 | 1.0e+00 | 0 | 0 |
| stack_2 | 1x2x32 | 2.4e-07 | 1.0e+00 | 0 | 0 |
| cat_2 | 1x386x32 | 1.5e-03 | 1.0e+00 | 0 | 0 |
| where_4 | 1x386x32 | 1.5e-03 | 1.0e+00 | 0 | 0 |
| linear_33 | 1x32x512 | 6.0e-08 | 1.4e-01 | 0 | 0 |
| linear_34 | 1x32x512 | 6.0e-08 | 3.4e-01 | 0 | 0 |
| add_25 | 1x32x512 | 2.4e-07 | 1.2e+00 | 0 | 0 |
| linear_35 | 1x32x512 | 1.7e-04 | 6.9e-01 | 0 | 0 |

### surge-draw-1001

| tensor | shape | largest difference | largest value (CPU) | NaN on WebGPU | NaN on CPU |
| --- | --- | --- | --- | --- | --- |
| mean | 1x176400 | 0.0e+00 | 5.9e-07 | 0 | 0 |
| conv1d_1 | 1x160x401 | 8.5e-14 | 5.9e-07 | 0 | 0 |
| conv1d_2 | 1x1026x401 | 8.0e-11 | 1.2e-04 | 0 | 0 |
| mul_2 | 1x513x401 | 1.5e-05 | 1.0e+02 | 0 | 0 |
| amax_2 | scalar | 0.0e+00 | 7.9e+01 | 0 | 0 |
| maximum_1 | 1x513x401 | 1.5e-05 | 1.0e+02 | 0 | 0 |
| clamp_min_3 | 1x513x401 | 0.0e+00 | 1.0e+02 | 0 | 0 |
| mean_1 | 1x1x401 | 0.0e+00 | 1.0e+02 | 0 | 0 |
| sub_5 | 1x1x401 | 0.0e+00 | 1.0e+00 | 0 | 0 |
| conv1d_3 | 1x1104x401 | 5.8e-11 | 2.5e-04 | 0 | 0 |
| sqrt | 1x552x401 | 5.8e-11 | 2.5e-04 | 0 | 0 |
| sum_1 | 1x401 | 7.5e-08 | 2.2e-01 | 0 | 0 |
| sum_2 | 1x401 | 4.1e-10 | 4.6e-04 | 0 | 0 |
| div_2 | 1x401 | 3.3e+00 | 2.8e+03 | 275 | 275 |
| where | 1x401 | 3.3e+00 | 2.8e+03 | 0 | 0 |
| sub_6 | 1x401 | 4.9e-02 | 1.0e+00 | 0 | 0 |
| cat_1 | 1x2x401 | 4.9e-02 | 1.0e+00 | 0 | 0 |
| conv1d_4 | 1x502x401 | 2.1e-13 | 8.5e-08 | 0 | 0 |
| mul_9 | 1x251x401 | 1.3e-05 | 3.2e+01 | 0 | 0 |
| layer_norm_16 | 401x1x219 | 2.1e-03 | 7.3e+00 | 85191 | 0 |
| leaky_relu_6 | 401x3x219 | 1.2e-01 | 3.9e+02 | 255573 | 0 |
| conv1d_12 | 401x1x384 | 1.5e-01 | 4.6e+02 | 149376 | 0 |
| softmax | 401x384 | 8.7e-02 | 9.9e-01 | 0 | 0 |
| stack_1 | 1x384x32 | 8.7e-02 | 9.9e-01 | 0 | 0 |
| where_1 | 1x384x32 | 2.3e-05 | 9.9e-01 | 0 | 0 |
| stack_2 | 1x2x32 | 3.8e-03 | 1.0e+00 | 0 | 0 |
| cat_2 | 1x386x32 | 3.8e-03 | 1.0e+00 | 0 | 0 |
| where_4 | 1x386x32 | 3.8e-03 | 1.0e+00 | 0 | 0 |
| linear_33 | 1x32x512 | 0.0e+00 | 2.6e-01 | 0 | 0 |
| linear_34 | 1x32x512 | 1.3e-03 | 3.4e-01 | 0 | 0 |
| add_25 | 1x32x512 | 1.3e-03 | 1.4e+00 | 0 | 0 |
| linear_35 | 1x32x512 | 7.5e-06 | 8.0e-01 | 0 | 0 |

### surge-draw-1004

| tensor | shape | largest difference | largest value (CPU) | NaN on WebGPU | NaN on CPU |
| --- | --- | --- | --- | --- | --- |
| mean | 1x176400 | 0.0e+00 | 4.3e-02 | 0 | 0 |
| conv1d_1 | 1x160x401 | 7.5e-09 | 4.3e-02 | 0 | 0 |
| conv1d_2 | 1x1026x401 | 1.7e-06 | 1.5e+00 | 0 | 0 |
| mul_2 | 1x513x401 | 7.2e-03 | 1.0e+02 | 0 | 0 |
| amax_2 | scalar | 5.2e-06 | 3.7e+00 | 0 | 0 |
| maximum_1 | 1x513x401 | 1.1e-03 | 7.6e+01 | 0 | 0 |
| clamp_min_3 | 1x513x401 | 7.2e-04 | 1.0e+02 | 0 | 0 |
| mean_1 | 1x1x401 | 4.6e-05 | 9.6e+01 | 0 | 0 |
| sub_5 | 1x1x401 | 5.4e-07 | 9.6e-01 | 0 | 0 |
| conv1d_3 | 1x1104x401 | 2.1e-06 | 2.5e+00 | 0 | 0 |
| sqrt | 1x552x401 | 1.9e-06 | 2.6e+00 | 0 | 0 |
| sum_1 | 1x401 | 6.8e-03 | 2.9e+04 | 0 | 0 |
| sum_2 | 1x401 | 1.1e-05 | 3.2e+01 | 0 | 0 |
| div_2 | 1x401 | 2.4e-03 | 3.3e+03 | 178 | 178 |
| where | 1x401 | 2.4e-03 | 3.3e+03 | 0 | 0 |
| sub_6 | 1x401 | 2.1e-06 | 1.0e+00 | 0 | 0 |
| cat_1 | 1x2x401 | 2.1e-06 | 1.0e+00 | 0 | 0 |
| conv1d_4 | 1x502x401 | 6.8e-09 | 3.3e-03 | 0 | 0 |
| mul_9 | 1x251x401 | 4.0e-04 | 3.2e+01 | 0 | 0 |
| layer_norm_16 | 401x1x219 | 9.6e-05 | 5.1e+00 | 37887 | 0 |
| leaky_relu_6 | 401x3x219 | 2.1e-03 | 4.0e+02 | 113661 | 0 |
| conv1d_12 | 401x1x384 | 2.3e-03 | 5.6e+02 | 66432 | 0 |
| softmax | 401x384 | 8.7e-02 | 1.0e+00 | 0 | 0 |
| stack_1 | 1x384x32 | 8.7e-02 | 1.0e+00 | 0 | 0 |
| where_1 | 1x384x32 | 2.5e-04 | 1.0e+00 | 0 | 0 |
| stack_2 | 1x2x32 | 3.0e-07 | 1.0e+00 | 0 | 0 |
| cat_2 | 1x386x32 | 2.5e-04 | 1.0e+00 | 0 | 0 |
| where_4 | 1x386x32 | 2.5e-04 | 1.0e+00 | 0 | 0 |
| linear_33 | 1x32x512 | 7.5e-08 | 2.5e-01 | 0 | 0 |
| linear_34 | 1x32x512 | 4.5e-08 | 3.4e-01 | 0 | 0 |
| add_25 | 1x32x512 | 2.4e-07 | 1.4e+00 | 0 | 0 |
| linear_35 | 1x32x512 | 4.3e-05 | 1.3e+00 | 0 | 0 |

### surge-draw-1005

| tensor | shape | largest difference | largest value (CPU) | NaN on WebGPU | NaN on CPU |
| --- | --- | --- | --- | --- | --- |
| mean | 1x176400 | 0.0e+00 | 1.3e-01 | 0 | 0 |
| conv1d_1 | 1x160x401 | 2.2e-08 | 1.3e-01 | 0 | 0 |
| conv1d_2 | 1x1026x401 | 1.1e-05 | 1.2e+01 | 0 | 0 |
| mul_2 | 1x513x401 | 5.9e-03 | 1.0e+02 | 0 | 0 |
| amax_2 | scalar | 5.7e-06 | 2.2e+01 | 0 | 0 |
| maximum_1 | 1x513x401 | 5.5e-04 | 5.8e+01 | 0 | 0 |
| clamp_min_3 | 1x513x401 | 5.5e-04 | 1.0e+02 | 0 | 0 |
| mean_1 | 1x1x401 | 4.6e-05 | 7.9e+01 | 0 | 0 |
| sub_5 | 1x1x401 | 5.4e-07 | 7.6e-01 | 0 | 0 |
| conv1d_3 | 1x1104x401 | 1.4e-05 | 1.4e+01 | 0 | 0 |
| sqrt | 1x552x401 | 1.4e-05 | 1.5e+01 | 0 | 0 |
| sum_1 | 1x401 | 1.1e+00 | 1.0e+06 | 0 | 0 |
| sum_2 | 1x401 | 2.9e-04 | 1.9e+02 | 0 | 0 |
| div_2 | 1x401 | 2.5e+02 | 8.4e+03 | 103 | 82 |
| where | 1x401 | 2.5e+02 | 8.4e+03 | 0 | 0 |
| sub_6 | 1x401 | 8.5e-01 | 1.0e+00 | 0 | 0 |
| cat_1 | 1x2x401 | 8.5e-01 | 1.0e+00 | 0 | 0 |
| conv1d_4 | 1x502x401 | 2.6e-08 | 2.7e-02 | 0 | 0 |
| mul_9 | 1x251x401 | 2.7e-03 | 3.2e+01 | 0 | 0 |
| layer_norm_16 | 401x1x219 | 8.0e+00 | 1.6e+01 | 56940 | 0 |
| leaky_relu_6 | 401x3x219 | 1.3e+02 | 5.5e+02 | 170820 | 0 |
| conv1d_12 | 401x1x384 | 8.5e+01 | 5.2e+02 | 99840 | 0 |
| softmax | 401x384 | 8.7e-02 | 1.0e+00 | 0 | 0 |
| stack_1 | 1x384x32 | 8.7e-02 | 1.0e+00 | 0 | 0 |
| where_1 | 1x384x32 | 5.9e-04 | 1.0e+00 | 0 | 0 |
| stack_2 | 1x2x32 | 8.0e-01 | 1.0e+00 | 0 | 0 |
| cat_2 | 1x386x32 | 8.0e-01 | 1.0e+00 | 0 | 0 |
| where_4 | 1x386x32 | 8.0e-01 | 1.0e+00 | 0 | 0 |
| linear_33 | 1x32x512 | 3.0e-08 | 2.0e-01 | 0 | 0 |
| linear_34 | 1x32x512 | 2.7e-01 | 3.4e-01 | 0 | 0 |
| add_25 | 1x32x512 | 2.7e-01 | 1.3e+00 | 0 | 0 |
| linear_35 | 1x32x512 | 1.2e-04 | 1.2e+00 | 0 | 0 |

### surge-draw-1006

| tensor | shape | largest difference | largest value (CPU) | NaN on WebGPU | NaN on CPU |
| --- | --- | --- | --- | --- | --- |
| mean | 1x176400 | 0.0e+00 | 7.0e-02 | 0 | 0 |
| conv1d_1 | 1x160x401 | 7.5e-09 | 6.4e-02 | 0 | 0 |
| conv1d_2 | 1x1026x401 | 3.0e-06 | 3.9e+00 | 0 | 0 |
| mul_2 | 1x513x401 | 8.3e-03 | 1.0e+02 | 0 | 0 |
| amax_2 | scalar | 1.9e-06 | 1.3e+01 | 0 | 0 |
| maximum_1 | 1x513x401 | 3.7e-04 | 6.7e+01 | 0 | 0 |
| clamp_min_3 | 1x513x401 | 3.7e-04 | 1.0e+02 | 0 | 0 |
| mean_1 | 1x1x401 | 3.8e-05 | 8.8e+01 | 0 | 0 |
| sub_5 | 1x1x401 | 4.2e-07 | 8.6e-01 | 0 | 0 |
| conv1d_3 | 1x1104x401 | 4.1e-06 | 4.9e+00 | 0 | 0 |
| sqrt | 1x552x401 | 3.8e-06 | 5.2e+00 | 0 | 0 |
| sum_1 | 1x401 | 1.4e-01 | 2.2e+05 | 0 | 0 |
| sum_2 | 1x401 | 6.1e-05 | 9.4e+01 | 0 | 0 |
| div_2 | 1x401 | 2.7e+02 | 4.4e+03 | 153 | 118 |
| where | 1x401 | 2.7e+02 | 4.4e+03 | 0 | 0 |
| sub_6 | 1x401 | 8.7e-01 | 1.0e+00 | 0 | 0 |
| cat_1 | 1x2x401 | 8.7e-01 | 1.0e+00 | 0 | 0 |
| conv1d_4 | 1x502x401 | 8.4e-09 | 7.8e-03 | 0 | 0 |
| mul_9 | 1x251x401 | 7.0e-04 | 3.2e+01 | 0 | 0 |
| layer_norm_16 | 401x1x219 | 8.6e+00 | 1.6e+01 | 64167 | 0 |
| leaky_relu_6 | 401x3x219 | 1.2e+02 | 5.6e+02 | 192501 | 0 |
| conv1d_12 | 401x1x384 | 7.8e+01 | 8.5e+02 | 112512 | 0 |
| softmax | 401x384 | 8.7e-02 | 1.0e+00 | 0 | 0 |
| stack_1 | 1x384x32 | 8.7e-02 | 1.0e+00 | 0 | 0 |
| where_1 | 1x384x32 | 8.5e-05 | 1.0e+00 | 0 | 0 |
| stack_2 | 1x2x32 | 8.3e-01 | 1.0e+00 | 0 | 0 |
| cat_2 | 1x386x32 | 8.3e-01 | 1.0e+00 | 0 | 0 |
| where_4 | 1x386x32 | 8.3e-01 | 1.0e+00 | 0 | 0 |
| linear_33 | 1x32x512 | 4.5e-08 | 2.2e-01 | 0 | 0 |
| linear_34 | 1x32x512 | 2.8e-01 | 3.4e-01 | 0 | 0 |
| add_25 | 1x32x512 | 2.8e-01 | 1.4e+00 | 0 | 0 |
| linear_35 | 1x32x512 | 1.5e-05 | 1.1e+00 | 0 | 0 |

## Minimal reproduction

| case | output | onnxruntime CPU | onnxruntime-web WASM | onnxruntime-web WebGPU |
| --- | --- | --- | --- | --- |
| constant | normalized | all 0 | all 0 | all NaN |
| constant | softmax | 0.004566 to 0.004566, sum 1 | 0.004566 to 0.004566, sum 1 | all 0 |
| constant | root | all NaN | all NaN | all NaN |
| constant | softmax_of_root | all NaN | all NaN | all 0 |
| constant | magnitude | 0 of 219 zero, largest relative error 4.7e-08 | 0 of 219 zero, largest relative error 4.7e-08 | 0 of 219 zero, largest relative error 4.7e-08 |
| quiet | normalized | -2.026 to 1.936, sum 0.02604 | -2.026 to 1.936, sum 0.02603 | -1.709 to 1.632, sum 0.02196 |
| quiet | softmax | 0.0004419 to 0.02323, sum 1 | 0.0004419 to 0.02323, sum 1 | 0.0006622 to 0.01871, sum 1 |
| quiet | root | all NaN | all NaN | all NaN |
| quiet | softmax_of_root | all NaN | all NaN | all 0 |
| quiet | magnitude | 0 of 219 zero, largest relative error 5.4e-08 | 0 of 219 zero, largest relative error 5.4e-08 | 0 of 219 zero, largest relative error 6.4e-08 |
| loud | normalized | -3.515 to 2.963, sum 1.622e-05 | -3.515 to 2.963, sum 0.0001061 | -3.515 to 2.963, sum 1.573e-05 |
| loud | softmax | 8.127e-05 to 0.05287, sum 1 | 8.127e-05 to 0.05287, sum 1 | 8.127e-05 to 0.05287, sum 1 |
| loud | root | all NaN | all NaN | all NaN |
| loud | softmax_of_root | all NaN | all NaN | all 0 |
| loud | magnitude | 0 of 219 zero, largest relative error 6.8e-08 | 0 of 219 zero, largest relative error 6.8e-08 | 0 of 219 zero, largest relative error 1e-07 |
| tiny | normalized | -3.487e-17 to 2.813e-16, sum -4.913e-22 | -3.487e-17 to 2.813e-16, sum 3.747e-22 | -3.487e-17 to 2.813e-16, sum -4.904e-22 |
| tiny | softmax | 0.004566 to 0.004566, sum 1 | 0.004566 to 0.004566, sum 1 | 0.004566 to 0.004566, sum 1 |
| tiny | root | 1e-11 to 1e-09, sum 4.737e-08 | 1e-11 to 1e-09, sum 4.737e-08 | 1e-11 to 1e-09, sum 4.737e-08 |
| tiny | softmax_of_root | 0.004566 to 0.004566, sum 1 | 0.004566 to 0.004566, sum 1 | 0.004566 to 0.004566, sum 1 |
| tiny | magnitude | 0 of 219 zero, largest relative error 0.027 | 0 of 219 zero, largest relative error 0.027 | 166 of 219 zero, largest relative error 1 |

## The reproduction under other onnxruntime-web versions (WASM not run)

### onnxruntime-web 1.31.1

| case | output | onnxruntime CPU | onnxruntime-web WASM | onnxruntime-web WebGPU |
| --- | --- | --- | --- | --- |
| constant | normalized | all 0 | not run | all NaN |
| constant | softmax | 0.004566 to 0.004566, sum 1 | not run | all 0 |
| constant | root | all NaN | not run | all NaN |
| constant | softmax_of_root | all NaN | not run | all 0 |
| constant | magnitude | 0 of 219 zero, largest relative error 4.7e-08 | not run | 0 of 219 zero, largest relative error 4.7e-08 |
| quiet | normalized | -2.026 to 1.936, sum 0.02604 | not run | -1.709 to 1.632, sum 0.02196 |
| quiet | softmax | 0.0004419 to 0.02323, sum 1 | not run | 0.0006622 to 0.01871, sum 1 |
| quiet | root | all NaN | not run | all NaN |
| quiet | softmax_of_root | all NaN | not run | all 0 |
| quiet | magnitude | 0 of 219 zero, largest relative error 5.4e-08 | not run | 0 of 219 zero, largest relative error 6.4e-08 |
| loud | normalized | -3.515 to 2.963, sum 1.622e-05 | not run | -3.515 to 2.963, sum 1.573e-05 |
| loud | softmax | 8.127e-05 to 0.05287, sum 1 | not run | 8.127e-05 to 0.05287, sum 1 |
| loud | root | all NaN | not run | all NaN |
| loud | softmax_of_root | all NaN | not run | all 0 |
| loud | magnitude | 0 of 219 zero, largest relative error 6.8e-08 | not run | 0 of 219 zero, largest relative error 1e-07 |
| tiny | normalized | -3.487e-17 to 2.813e-16, sum -4.913e-22 | not run | -3.487e-17 to 2.813e-16, sum -4.904e-22 |
| tiny | softmax | 0.004566 to 0.004566, sum 1 | not run | 0.004566 to 0.004566, sum 1 |
| tiny | root | 1e-11 to 1e-09, sum 4.737e-08 | not run | 1e-11 to 1e-09, sum 4.737e-08 |
| tiny | softmax_of_root | 0.004566 to 0.004566, sum 1 | not run | 0.004566 to 0.004566, sum 1 |
| tiny | magnitude | 0 of 219 zero, largest relative error 0.027 | not run | 166 of 219 zero, largest relative error 1 |

### onnxruntime-web 1.33.0-dev.20261112-74f861c52

| case | output | onnxruntime CPU | onnxruntime-web WASM | onnxruntime-web WebGPU |
| --- | --- | --- | --- | --- |
| constant | normalized | all 0 | not run | all 0 |
| constant | softmax | 0.004566 to 0.004566, sum 1 | not run | 0.004566 to 0.004566, sum 1 |
| constant | root | all NaN | not run | all NaN |
| constant | softmax_of_root | all NaN | not run | all 0 |
| constant | magnitude | 0 of 219 zero, largest relative error 4.7e-08 | not run | 0 of 219 zero, largest relative error 4.7e-08 |
| quiet | normalized | -2.026 to 1.936, sum 0.02604 | not run | -2.026 to 1.936, sum 0.02604 |
| quiet | softmax | 0.0004419 to 0.02323, sum 1 | not run | 0.0004419 to 0.02323, sum 1 |
| quiet | root | all NaN | not run | all NaN |
| quiet | softmax_of_root | all NaN | not run | all 0 |
| quiet | magnitude | 0 of 219 zero, largest relative error 5.4e-08 | not run | 0 of 219 zero, largest relative error 6.4e-08 |
| loud | normalized | -3.515 to 2.963, sum 1.622e-05 | not run | -3.515 to 2.963, sum 0.0001061 |
| loud | softmax | 8.127e-05 to 0.05287, sum 1 | not run | 8.127e-05 to 0.05287, sum 1 |
| loud | root | all NaN | not run | all NaN |
| loud | softmax_of_root | all NaN | not run | all 0 |
| loud | magnitude | 0 of 219 zero, largest relative error 6.8e-08 | not run | 0 of 219 zero, largest relative error 1e-07 |
| tiny | normalized | -3.487e-17 to 2.813e-16, sum -4.913e-22 | not run | -3.487e-17 to 2.813e-16, sum -4.904e-22 |
| tiny | softmax | 0.004566 to 0.004566, sum 1 | not run | 0.004566 to 0.004566, sum 1 |
| tiny | root | 1e-11 to 1e-09, sum 4.737e-08 | not run | 1e-11 to 1e-09, sum 4.737e-08 |
| tiny | softmax_of_root | 0.004566 to 0.004566, sum 1 | not run | 0.004566 to 0.004566, sum 1 |
| tiny | magnitude | 0 of 219 zero, largest relative error 0.027 | not run | 166 of 219 zero, largest relative error 1 |

## The two causes mended (5 steps)

| sample | sketch tokens, WebGPU mended against CPU mended | events, WebGPU mended against CPU mended | events, WebGPU mended against CPU published | events, CPU mended against CPU published |
| --- | --- | --- | --- | --- |
| noise-burst | 2.5e-05 | 8.5e-06 | 8.7e-06 | 2.4e-07 |
| sine-220 | 1.7e-04 | 3.1e-05 | 3.1e-05 | 2.4e-07 |
| surge-draw-1001 | 6.9e-06 | 4.3e-06 | 4.8e-06 | 4.9e-07 |
| surge-draw-1004 | 4.6e-05 | 4.0e-06 | 3.9e-06 | 3.0e-07 |
| surge-draw-1005 | 1.2e-04 | 2.7e-06 | 4.5e-03 | 4.5e-03 |
| surge-draw-1006 | 9.2e-06 | 2.5e-06 | 5.8e-02 | 5.8e-02 |
