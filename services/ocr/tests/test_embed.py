"""记忆向量化的单元测试（11 号分支）：分词规则、模型不在时的报错；模型在时：确定性、近义句比无关句更像。

怎么跑
    .venv/bin/python -m unittest discover -s services/ocr/tests
模型目录：环境变量 GSD_EMBED_MODEL，没设就找仓库主目录的 .models/bge-small-zh-v1.5（tools/fetch_embed_model.py 下载）。
没有模型时，要模型的几项跳过。句子都是编的。
"""
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, "tools"))

from memory import tokenizer  # noqa: E402
import fetch_embed_model  # noqa: E402

MODEL_DIR = os.environ.get("GSD_EMBED_MODEL") or fetch_embed_model.default_dir()
HAS_MODEL = os.path.isfile(os.path.join(MODEL_DIR, "model.onnx")) and os.path.isfile(os.path.join(MODEL_DIR, "vocab.txt"))
try:
    import numpy  # noqa: F401
    import onnxruntime  # noqa: F401

    HAS_DEPS = True
except ImportError:
    HAS_DEPS = False


def tiny_vocab():
    words = ["[PAD]", "[UNK]", "[CLS]", "[SEP]", "我", "明", "天", "考", "试", "，", "!", "ab", "##c", "##cd", "a", "DD", "##L"]
    f = tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False, encoding="utf-8")
    f.write("\n".join(words) + "\n")
    f.close()
    return f.name, {w: i for i, w in enumerate(words)}


class TokenizerTest(unittest.TestCase):
    def setUp(self):
        path, self.v = tiny_vocab()
        self.tok = tokenizer.Tokenizer(path)

    def ids(self, *words):
        return [self.v[w] for w in words]

    def test_chinese_chars_split(self):
        self.assertEqual(self.tok.encode("我明天考试"), self.ids("[CLS]", "我", "明", "天", "考", "试", "[SEP]"))

    def test_punctuation_and_space(self):
        self.assertEqual(self.tok.encode("我，  明!"), self.ids("[CLS]", "我", "，", "明", "!", "[SEP]"))

    def test_wordpiece_longest_match(self):
        self.assertEqual(self.tok.encode("abcd abc"), self.ids("[CLS]", "ab", "##cd", "ab", "##c", "[SEP]"))

    def test_unknown_word_is_one_unk(self):
        self.assertEqual(self.tok.encode("abx"), self.ids("[CLS]", "[UNK]", "[SEP]"))

    def test_no_lowercase(self):
        # 模型自带的设置是不转小写
        self.assertEqual(self.tok.encode("DDL"), self.ids("[CLS]", "DD", "##L", "[SEP]"))
        self.assertEqual(self.tok.encode("ddl"), self.ids("[CLS]", "[UNK]", "[SEP]"))

    def test_control_chars_removed_and_truncate(self):
        self.assertEqual(self.tok.encode("我\x00​明"), self.ids("[CLS]", "我", "明", "[SEP]"))
        self.assertEqual(len(self.tok.encode("我" * 1000, 16)), 16)


@unittest.skipUnless(HAS_DEPS, "没装 onnxruntime / numpy")
class EmbedMissingTest(unittest.TestCase):
    def test_model_missing(self):
        from memory import embed

        with self.assertRaises(embed.ModelMissing):
            embed.embed(["你好"], os.path.join(tempfile.gettempdir(), "gsd-no-such-model"))
        st = embed.status(os.path.join(tempfile.gettempdir(), "gsd-no-such-model"))
        self.assertFalse(st["model"])


@unittest.skipUnless(HAS_DEPS and HAS_MODEL, "没有 bge-small-zh 模型文件")
class EmbedModelTest(unittest.TestCase):
    def test_real_vocab(self):
        tok = tokenizer.Tokenizer(os.path.join(MODEL_DIR, "vocab.txt"))
        ids = tok.encode("明天考试")
        self.assertEqual(len(ids), 6)
        self.assertNotIn(tok.unk, ids)

    def test_deterministic_and_normalized(self):
        from memory import embed

        a = embed.embed_b64(["下周三有一场模拟考，有点紧张"], MODEL_DIR)[0]
        b = embed.embed_b64(["下周三有一场模拟考，有点紧张"], MODEL_DIR)[0]
        self.assertEqual(a, b)
        v = embed.embed(["随便一句话"], MODEL_DIR)[0]
        self.assertEqual(v.shape, (512,))
        self.assertAlmostEqual(float((v * v).sum()), 1.0, places=4)

    def test_paraphrase_closer_than_unrelated(self):
        from memory import embed

        a, b, c = embed.embed(["周五要去医院复查", "这周五得去医院复诊", "最喜欢吃草莓蛋糕"], MODEL_DIR)
        self.assertGreater(float(a @ b), float(a @ c) + 0.15)


if __name__ == "__main__":
    unittest.main()
