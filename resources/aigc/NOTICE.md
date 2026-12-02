# AIGC Text Detector Chinese V3

The tokenizer and model architecture come from Yuchuan Tian's Chinese V3 detector, revision `47695ff451b32c225dd938f4f478f7fdc6aa6bb0`. The project and checkpoint are licensed under Apache-2.0. [Upstream project](https://github.com/YuchuanTian/AIGC_text_detector) · [Model repository](https://huggingface.co/yuchuantian/AIGC_detector_zhv3/tree/47695ff451b32c225dd938f4f478f7fdc6aa6bb0) · [Apache-2.0 license](LICENSE)

`zhv3-f8d1e1ec.onnx` is a Fiction Writer export of the evaluation graph. The graph refers to the learned parameters in the matching Hugging Face Safetensors conversion, which Writer downloads on request. [Conversion provenance](https://huggingface.co/yuchuantian/AIGC_detector_zhv3/discussions/1) · [Pinned weights](https://huggingface.co/yuchuantian/AIGC_detector_zhv3/resolve/f8d1e1ecc87f37449968bd1d8ea3d17a5615a887/model.safetensors)

To regenerate the graph, install `onnx==1.20.1` in a build environment and run `python scripts/export-aigc-onnx.py path/to/model.safetensors` with the pinned weights. The desktop app needs no Python environment.
