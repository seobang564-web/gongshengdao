"""bge-small-zh 的分词器（BERT WordPiece），只用标准库。11 号分支 feat/memory。

照模型自带 tokenizer.json 的设置写（Xenova/bge-small-zh-v1.5）：
    归一化   BertNormalizer：clean_text、中文字两边加空格；**不转小写、不去重音**（lowercase False, strip_accents None）
    预分词   BertPreTokenizer：按空白切，每个标点单独成一段
    模型     WordPiece：最长匹配，续接的片段加 ##，一个词超过 100 个字或拼不出来就是 [UNK]
    模板     [CLS] 句子 [SEP]，token_type 全 0
这样不用装 tokenizers / transformers。
"""
import unicodedata

MAX_CHARS_PER_WORD = 100


def _is_whitespace(ch):
    if ch in (" ", "\t", "\n", "\r"):
        return True
    return unicodedata.category(ch) == "Zs"


def _is_control(ch):
    if ch in ("\t", "\n", "\r"):
        return False
    return unicodedata.category(ch) in ("Cc", "Cf", "Cn", "Co", "Cs")


def _is_punctuation(ch):
    cp = ord(ch)
    if 33 <= cp <= 47 or 58 <= cp <= 64 or 91 <= cp <= 96 or 123 <= cp <= 126:
        return True
    return unicodedata.category(ch).startswith("P")


def _is_chinese(cp):
    return (
        0x4E00 <= cp <= 0x9FFF
        or 0x3400 <= cp <= 0x4DBF
        or 0x20000 <= cp <= 0x2A6DF
        or 0x2A700 <= cp <= 0x2B73F
        or 0x2B740 <= cp <= 0x2B81F
        or 0x2B820 <= cp <= 0x2CEAF
        or 0xF900 <= cp <= 0xFAFF
        or 0x2F800 <= cp <= 0x2FA1F
    )


def normalize(text):
    out = []
    for ch in text:
        cp = ord(ch)
        if cp == 0 or cp == 0xFFFD or _is_control(ch):
            continue
        if _is_whitespace(ch):
            out.append(" ")
        elif _is_chinese(cp):
            out.append(" %s " % ch)
        else:
            out.append(ch)
    return "".join(out)


def pre_tokenize(text):
    words = []
    for chunk in text.split():
        cur = []
        for ch in chunk:
            if _is_punctuation(ch):
                if cur:
                    words.append("".join(cur))
                    cur = []
                words.append(ch)
            else:
                cur.append(ch)
        if cur:
            words.append("".join(cur))
    return words


class Tokenizer:
    def __init__(self, vocab_path):
        self.vocab = {}
        with open(vocab_path, "r", encoding="utf-8") as f:
            for i, line in enumerate(f):
                tok = line.rstrip("\n")
                if tok not in self.vocab:
                    self.vocab[tok] = i
        self.unk = self.vocab["[UNK]"]
        self.cls = self.vocab["[CLS]"]
        self.sep = self.vocab["[SEP]"]

    def wordpiece(self, word):
        if len(word) > MAX_CHARS_PER_WORD:
            return [self.unk]
        ids = []
        start = 0
        while start < len(word):
            end = len(word)
            found = None
            while start < end:
                piece = word[start:end]
                if start > 0:
                    piece = "##" + piece
                if piece in self.vocab:
                    found = self.vocab[piece]
                    break
                end -= 1
            if found is None:
                return [self.unk]
            ids.append(found)
            start = end
        return ids

    def encode(self, text, max_len=512):
        """返回 input_ids（含 [CLS] / [SEP]），超长的截掉尾巴"""
        ids = []
        for w in pre_tokenize(normalize(text)):
            ids.extend(self.wordpiece(w))
        ids = ids[: max_len - 2]
        return [self.cls] + ids + [self.sep]
