"""
Same-architecture stand-ins for the in-browser models, with random weights,
for timing only (tools/hearing/bench.ts): what matters for speed is the shape
of the network (layers, widths, the 30 s / 1500-frame Whisper encoder, the
vocabulary-wide output layer), not what the weights say. Built where the real
files can't be downloaded; int8-quantized the way transformers.js's q8 files
are (onnxruntime dynamic quantization of the MatMuls).

  python3 tools/hearing/synth-models.py OUT_DIR

Writes OUT_DIR/{minilm,whisper-tiny,whisper-base}-{encoder,decoder}.onnx (MiniLM: encoder only),
fp32 and *_q8.onnx.
"""
import os, sys
import numpy as np
import onnx
from onnx import TensorProto, helper as H, numpy_helper as N
from onnxruntime.quantization import QuantType, quantize_dynamic

OUT = sys.argv[1] if len(sys.argv) > 1 else '/tmp/synth-models'
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(0)


class G:
    def __init__(self):
        self.nodes, self.inits, self.n = [], [], 0

    def name(self, p='t'):
        self.n += 1
        return f'{p}{self.n}'

    def w(self, *shape, scale=0.02):
        nm = self.name('w')
        self.inits.append(N.from_array((rng.standard_normal(shape) * scale).astype(np.float32), nm))
        return nm

    def const(self, arr):
        nm = self.name('c')
        self.inits.append(N.from_array(np.asarray(arr), nm))
        return nm

    def op(self, t, ins, out=None, **kw):
        out = out or self.name(t.lower())
        self.nodes.append(H.make_node(t, ins, [out], **kw))
        return out

    def linear(self, x, i, o, bias=True):
        y = self.op('MatMul', [x, self.w(i, o)])
        return self.op('Add', [y, self.w(o)]) if bias else y

    def ln(self, x, d):
        return self.op('LayerNormalization', [x, self.const(np.ones(d, np.float32)), self.const(np.zeros(d, np.float32))], axis=-1, epsilon=1e-5)

    def gelu(self, x):
        e = self.op('Erf', [self.op('Div', [x, self.const(np.float32(1.4142135))])])
        return self.op('Mul', [self.op('Mul', [x, self.const(np.float32(0.5))]), self.op('Add', [e, self.const(np.float32(1.0))])])

    def heads(self, x, h, dh):
        # [B, T, h*dh] -> [B, h, T, dh]
        r = self.op('Reshape', [x, self.const(np.array([0, -1, h, dh], np.int64))])
        return self.op('Transpose', [r], perm=[0, 2, 1, 3])

    def merge(self, x, d):
        t = self.op('Transpose', [x], perm=[0, 2, 1, 3])
        return self.op('Reshape', [t, self.const(np.array([0, -1, d], np.int64))])

    def attend(self, q, k, v, h, dh, d):
        qh, kh, vh = self.heads(q, h, dh), self.heads(k, h, dh), self.heads(v, h, dh)
        kt = self.op('Transpose', [kh], perm=[0, 1, 3, 2])
        s = self.op('Mul', [self.op('MatMul', [qh, kt]), self.const(np.float32(1 / np.sqrt(dh)))])
        p = self.op('Softmax', [s], axis=-1)
        return self.merge(self.op('MatMul', [p, vh]), d)

    def save(self, inputs, outputs, path):
        g = H.make_graph(self.nodes, 'g', inputs, outputs, self.inits)
        m = H.make_model(g, opset_imports=[H.make_opsetid('', 17)])
        m.ir_version = 8
        onnx.save(m, path)
        q = path.replace('.onnx', '_q8.onnx')
        quantize_dynamic(path, q, weight_type=QuantType.QInt8, op_types_to_quantize=['MatMul'])
        print(path, f'{os.path.getsize(path) / 1e6:.1f} MB', f'q8 {os.path.getsize(q) / 1e6:.1f} MB')


def minilm(path, vocab=30522, d=384, layers=6, h=12, ff=1536):
    g = G()
    ids = g.op('Gather', [g.w(vocab, d), 'input_ids'])
    x = g.ln(g.op('Add', [ids, g.op('Gather', [g.w(512, d), 'position_ids'])]), d)
    for _ in range(layers):
        a = g.attend(g.linear(x, d, d), g.linear(x, d, d), g.linear(x, d, d), h, d // h, d)
        x = g.ln(g.op('Add', [x, g.linear(a, d, d)]), d)
        f = g.linear(g.gelu(g.linear(x, d, ff)), ff, d)
        x = g.ln(g.op('Add', [x, f]), d)
    g.op('ReduceMean', [x], axes=[1], keepdims=0)
    g.nodes[-1].output[0] = 'embedding'
    g.save([H.make_tensor_value_info('input_ids', TensorProto.INT64, [1, 'L']), H.make_tensor_value_info('position_ids', TensorProto.INT64, [1, 'L'])], [H.make_tensor_value_info('embedding', TensorProto.FLOAT, [1, d])], path)


def minilm_hf(dir_, vocab_words, d=384, layers=6, h=12, ff=1536):
    """The same, laid out as transformers.js loads it (Xenova/all-MiniLM-L6-v2: config, tokenizer, onnx/model_quantized.onnx), random weights: end-to-end plumbing tests with `?models=local`."""
    import json
    os.makedirs(os.path.join(dir_, 'onnx'), exist_ok=True)
    vocab = ['[PAD]', '[UNK]', '[CLS]', '[SEP]', '[MASK]'] + sorted(set(vocab_words))
    g = G()
    L = g.op('Gather', [g.op('Shape', ['input_ids']), g.const(np.array(1, np.int64))])
    pos = g.op('Unsqueeze', [g.op('Range', [g.const(np.array(0, np.int64)), L, g.const(np.array(1, np.int64))]), g.const(np.array([0], np.int64))])
    x = g.ln(g.op('Add', [g.op('Gather', [g.w(len(vocab), d), 'input_ids']), g.op('Gather', [g.w(512, d), pos])]), d)
    x = g.op('Add', [x, g.op('Gather', [g.w(2, d), 'token_type_ids'])])
    for _ in range(layers):
        a = g.attend(g.linear(x, d, d), g.linear(x, d, d), g.linear(x, d, d), h, d // h, d)
        x = g.ln(g.op('Add', [x, g.linear(a, d, d)]), d)
        x = g.ln(g.op('Add', [x, g.linear(g.gelu(g.linear(x, d, ff)), ff, d)]), d)
    g.op('Identity', [x], out='last_hidden_state')
    io = lambda n: H.make_tensor_value_info(n, TensorProto.INT64, ['B', 'L'])
    g.save([io('input_ids'), io('attention_mask'), io('token_type_ids')], [H.make_tensor_value_info('last_hidden_state', TensorProto.FLOAT, ['B', 'L', d])], os.path.join(dir_, 'onnx', 'model.onnx'))
    os.replace(os.path.join(dir_, 'onnx', 'model_q8.onnx'), os.path.join(dir_, 'onnx', 'model_quantized.onnx'))
    os.remove(os.path.join(dir_, 'onnx', 'model.onnx'))
    json.dump({'model_type': 'bert', 'hidden_size': d, 'num_hidden_layers': layers, 'num_attention_heads': h, 'vocab_size': len(vocab), 'max_position_embeddings': 512}, open(os.path.join(dir_, 'config.json'), 'w'))
    json.dump({'do_lower_case': True, 'model_max_length': 512, 'tokenizer_class': 'BertTokenizer', 'unk_token': '[UNK]', 'cls_token': '[CLS]', 'sep_token': '[SEP]', 'pad_token': '[PAD]', 'mask_token': '[MASK]'}, open(os.path.join(dir_, 'tokenizer_config.json'), 'w'))
    special = [{'id': i, 'content': t, 'single_word': False, 'lstrip': False, 'rstrip': False, 'normalized': False, 'special': True} for i, t in enumerate(vocab[:5])]
    json.dump({
        'version': '1.0', 'truncation': None, 'padding': None, 'added_tokens': special,
        'normalizer': {'type': 'BertNormalizer', 'clean_text': True, 'handle_chinese_chars': True, 'strip_accents': None, 'lowercase': True},
        'pre_tokenizer': {'type': 'BertPreTokenizer'},
        'post_processor': {'type': 'TemplateProcessing', 'single': [{'SpecialToken': {'id': '[CLS]', 'type_id': 0}}, {'Sequence': {'id': 'A', 'type_id': 0}}, {'SpecialToken': {'id': '[SEP]', 'type_id': 0}}], 'pair': [{'SpecialToken': {'id': '[CLS]', 'type_id': 0}}, {'Sequence': {'id': 'A', 'type_id': 0}}, {'SpecialToken': {'id': '[SEP]', 'type_id': 0}}, {'Sequence': {'id': 'B', 'type_id': 1}}, {'SpecialToken': {'id': '[SEP]', 'type_id': 1}}], 'special_tokens': {'[CLS]': {'id': '[CLS]', 'ids': [2], 'tokens': ['[CLS]']}, '[SEP]': {'id': '[SEP]', 'ids': [3], 'tokens': ['[SEP]']}}},
        'decoder': {'type': 'WordPiece', 'prefix': '##', 'cleanup': True},
        'model': {'type': 'WordPiece', 'unk_token': '[UNK]', 'continuing_subword_prefix': '##', 'max_input_chars_per_word': 100, 'vocab': {t: i for i, t in enumerate(vocab)}},
    }, open(os.path.join(dir_, 'tokenizer.json'), 'w'))


def whisper(prefix, d, layers, h, vocab=51864):
    # Encoder: log-mel [1, 80, 3000] -> two convs (the second strided) -> 1500 frames -> layers -> per-layer cross K/V.
    g = G()
    c1 = g.gelu(g.op('Conv', ['mel', g.w(d, 80, 3), g.w(d)], pads=[1, 1], kernel_shape=[3]))
    c2 = g.gelu(g.op('Conv', [c1, g.w(d, d, 3), g.w(d)], pads=[1, 1], strides=[2], kernel_shape=[3]))
    x = g.op('Add', [g.op('Transpose', [c2], perm=[0, 2, 1]), g.w(1500, d)])
    for _ in range(layers):
        y = g.ln(x, d)
        x = g.op('Add', [x, g.linear(g.attend(g.linear(y, d, d), g.linear(y, d, d, False), g.linear(y, d, d), h, d // h, d), d, d)])
        y = g.ln(x, d)
        x = g.op('Add', [x, g.linear(g.gelu(g.linear(y, d, 4 * d)), 4 * d, d)])
    enc = g.ln(x, d)
    outs = []
    for i in range(layers):
        for kind in ('k', 'v'):
            o = g.linear(enc, d, d, kind == 'v')
            g.nodes[-1].output[0] = f'cross_{kind}{i}'
            outs.append(H.make_tensor_value_info(f'cross_{kind}{i}', TensorProto.FLOAT, [1, 1500, d]))
    g.save([H.make_tensor_value_info('mel', TensorProto.FLOAT, [1, 80, 3000])], outs, f'{prefix}-encoder.onnx')

    # Decoder, one token with the self-attention cache: embed, layers (self, cross, MLP), logits over the vocabulary.
    g = G()
    emb = g.w(vocab, d)
    x = g.op('Add', [g.op('Gather', [emb, 'token']), g.op('Gather', [g.w(448, d), 'pos'])])
    ins = [H.make_tensor_value_info('token', TensorProto.INT64, [1, 1]), H.make_tensor_value_info('pos', TensorProto.INT64, [1, 1])]
    outs = []
    for i in range(layers):
        ins += [H.make_tensor_value_info(n, TensorProto.FLOAT, [1, 'P' if n.startswith('past') else 1500, d]) for n in (f'past_k{i}', f'past_v{i}', f'cross_k{i}', f'cross_v{i}')]
        y = g.ln(x, d)
        k = g.op('Concat', [f'past_k{i}', g.linear(y, d, d, False)], out=f'present_k{i}', axis=1)
        v = g.op('Concat', [f'past_v{i}', g.linear(y, d, d)], out=f'present_v{i}', axis=1)
        outs += [H.make_tensor_value_info(k, TensorProto.FLOAT, [1, 'P1', d]), H.make_tensor_value_info(v, TensorProto.FLOAT, [1, 'P1', d])]
        x = g.op('Add', [x, g.linear(g.attend(g.linear(y, d, d), k, v, h, d // h, d), d, d)])
        y = g.ln(x, d)
        x = g.op('Add', [x, g.linear(g.attend(g.linear(y, d, d), f'cross_k{i}', f'cross_v{i}', h, d // h, d), d, d)])
        y = g.ln(x, d)
        x = g.op('Add', [x, g.linear(g.gelu(g.linear(y, d, 4 * d)), 4 * d, d)])
    x = g.ln(x, d)
    g.op('MatMul', [x, g.op('Transpose', [emb], perm=[1, 0])])
    g.nodes[-1].output[0] = 'logits'
    outs.append(H.make_tensor_value_info('logits', TensorProto.FLOAT, [1, 1, vocab]))
    g.save(ins, outs, f'{prefix}-decoder.onnx')


minilm(os.path.join(OUT, 'minilm.onnx'))
if len(sys.argv) > 2:
    # A transformers.js-shaped copy for `?models=local` (public/models/Xenova/all-MiniLM-L6-v2), vocabulary from the given word list.
    import json
    words = json.load(open(sys.argv[2]))['words']
    minilm_hf(os.path.join(OUT, 'Xenova', 'all-MiniLM-L6-v2'), words)
whisper(os.path.join(OUT, 'whisper-tiny'), d=384, layers=4, h=6)
whisper(os.path.join(OUT, 'whisper-base'), d=512, layers=6, h=8)
