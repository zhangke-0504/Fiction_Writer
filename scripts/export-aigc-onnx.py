"""Export the pinned Chinese V3 BERT graph; ONNX reads its weights from Safetensors.

Build-only usage (onnx==1.20.1):
  python scripts/export-aigc-onnx.py <pinned model.safetensors>
"""

import hashlib
import json
import sys
from pathlib import Path

import onnx
from onnx import TensorProto, helper
from onnx.external_data_helper import set_external_data


ROOT = Path(__file__).resolve().parent.parent
HEADER_SHA256 = 'd6663cf49a266338a365956dffa55a8392a47d20ed45286fd56ec3ec3c2a64ec'
OUTPUT = ROOT / 'resources' / 'aigc' / 'zhv3-f8d1e1ec.onnx'


def export(weights):
    with weights.open('rb') as stream:
        prefix = stream.read(8)
        header_size = int.from_bytes(prefix, 'little')
        header = stream.read(header_size)
    if hashlib.sha256(prefix + header).hexdigest() != HEADER_SHA256:
        raise ValueError('Use the pinned Chinese V3 Safetensors file listed in resources/aigc/NOTICE.md')
    metadata = json.loads(header)

    nodes = []
    initializers = {}

    def op(kind, *inputs, **attributes):
        output = f'{kind}_{len(nodes)}'
        nodes.append(helper.make_node(kind, inputs, [output], **attributes))
        return output

    def const(name, values, dtype=TensorProto.INT64):
        dimensions = [len(values)] if isinstance(values, list) else []
        values = values if dimensions else [values]
        initializers[name] = helper.make_tensor(name, dtype, dimensions, values)
        return name

    def parameter(name):
        entry = metadata[name]
        if name not in initializers:
            if entry['dtype'] != 'F32':
                raise ValueError(f'Unexpected weight precision for {name}')
            start, end = entry['data_offsets']
            tensor = TensorProto(name=name, data_type=TensorProto.FLOAT, dims=entry['shape'], raw_data=b'\0')
            set_external_data(tensor, 'model.safetensors', offset=8 + header_size + start, length=end - start)
            tensor.data_location = TensorProto.EXTERNAL
            tensor.ClearField('raw_data')
            initializers[name] = tensor
        return name

    def dense(value, name):
        weight = op('Transpose', parameter(name + '.weight'), perm=[1, 0])
        return op('Add', op('MatMul', value, weight), parameter(name + '.bias'))

    def normalize(value, name):
        return op('LayerNormalization', value, parameter(name + '.weight'), parameter(name + '.bias'),
                  axis=-1, epsilon=1e-12)

    zero = const('zero', 0)
    one = const('one', 1)
    attention_shape = const('attention_shape', [1, -1, 12, 64])
    hidden_shape = const('hidden_shape', [1, -1, 768])
    scale = const('attention_scale', 8.0, TensorProto.FLOAT)

    sequence_length = op('Gather', op('Shape', 'input_ids'), one, axis=0)
    positions = op('Range', zero, sequence_length, one)
    word = op('Gather', parameter('bert.embeddings.word_embeddings.weight'), 'input_ids')
    kind = op('Gather', parameter('bert.embeddings.token_type_embeddings.weight'), 'token_type_ids')
    position = op('Gather', parameter('bert.embeddings.position_embeddings.weight'), positions)
    hidden = normalize(op('Add', op('Add', word, kind), position), 'bert.embeddings.LayerNorm')

    mask = op('Sub', const('mask_one', 1.0, TensorProto.FLOAT), op('Cast', 'attention_mask', to=TensorProto.FLOAT))
    mask = op('Mul', mask, const('mask_negative', -10000.0, TensorProto.FLOAT))
    mask = op('Unsqueeze', mask, const('mask_axes', [1, 2]))

    for layer in range(12):
        prefix = f'bert.encoder.layer.{layer}'
        projections = []
        for name, permutation in [('query', [0, 2, 1, 3]), ('key', [0, 2, 3, 1]), ('value', [0, 2, 1, 3])]:
            output = dense(hidden, f'{prefix}.attention.self.{name}')
            projections.append(op('Transpose', op('Reshape', output, attention_shape), perm=permutation))
        query, key, value = projections
        attention = op('Softmax', op('Add', op('Div', op('MatMul', query, key), scale), mask), axis=-1)
        context = op('Transpose', op('MatMul', attention, value), perm=[0, 2, 1, 3])
        context = dense(op('Reshape', context, hidden_shape), f'{prefix}.attention.output.dense')
        context = normalize(op('Add', context, hidden), f'{prefix}.attention.output.LayerNorm')

        intermediate = op('Gelu', dense(context, f'{prefix}.intermediate.dense'))
        hidden = dense(intermediate, f'{prefix}.output.dense')
        hidden = normalize(op('Add', hidden, context), f'{prefix}.output.LayerNorm')

    first_token = op('Gather', hidden, zero, axis=1)
    pooled = op('Tanh', dense(first_token, 'bert.pooler.dense'))
    logits = dense(pooled, 'classifier')
    nodes.append(helper.make_node('Identity', [logits], ['logits']))

    inputs = [helper.make_tensor_value_info(name, TensorProto.INT64, [1, 'sequence'])
              for name in ('input_ids', 'token_type_ids', 'attention_mask')]
    output = helper.make_tensor_value_info('logits', TensorProto.FLOAT, [1, 2])
    graph = helper.make_graph(nodes, 'AIGC_detector_zhv3', inputs, [output], list(initializers.values()))
    model = helper.make_model(graph, producer_name='Fiction Writer', ir_version=9,
                              opset_imports=[helper.make_opsetid('', 20)])
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    # The weights file is intentionally never written or copied into the package.
    OUTPUT.write_bytes(model.SerializeToString())


if __name__ == '__main__':
    export(Path(sys.argv[1]))
