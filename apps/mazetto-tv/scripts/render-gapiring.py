"""Render the TV's generic offline Uzbek prompts with the approved Gapiring voice."""
import argparse
import hashlib
import io
import struct
import wave
from pathlib import Path
import numpy as np
from gapiring import Gapiring

UNITS = ["", "bir", "ikki", "uch", "to'rt", "besh", "olti", "yetti", "sakkiz", "to'qqiz"]
TENS = ["", "o'n", "yigirma", "o'ttiz", "qirq", "ellik", "oltmish", "yetmish", "sakson", "to'qson"]
LETTERS = ["a", "be", "se", "de", "e", "ef", "ge", "he", "i", "je", "ka", "el", "em", "en", "o", "pe", "qu", "er", "es", "te", "u", "ve", "dabl ve", "iks", "ye", "zet"]
RATE = 24000
APPROVED_SAMPLE_SHA256 = "42f26699b1ddbf436710a3d72f081fb8d75cf169afdb86bf4cd9932412e94b67"
MODEL_SHA256 = {
    "bundle.json": "f11272898d253ddb89bb89504c4a6460e2671ee0cd3b9ef5645fe2c455f2464f",
    "tokenizer.json": "7f210615ab309434b398f8b0323d68215b244ecca692a81652ea0c67cd1c2b44",
    "flow_lm_flow_int8.onnx": "7baffd61cf0e6e75995756526749e09c1a751aa6b254ca031c5c677408cc4703",
    "flow_lm_main_int8.onnx": "a5af4e0e4a4126b449179737209a38140ce2fb15d2810d98f90162c439dc0d75",
    "mimi_decoder_int8.onnx": "7008df92f364372980819258bae820427ffb7ec6cf8c5b5f61e7be69e76a2af6",
    "text_conditioner_int8.onnx": "0e2b36275200e0ec547dd45638b08b01faad01aa8f2d0ec52214f51a76d0eda1",
    "voices/f1.npy": "1c7bf3300cfb3bb68f44bf3ce48e9e25f242ef12297e37fd7995b81b6218c618",
}

def words(n):
    if n < 10:
        return [UNITS[n]] if n else []
    if n < 100:
        return [TENS[n//10]] + words(n % 10)
    if n < 1000:
        return (words(n//100) if n >= 200 else []) + ["yuz"] + words(n%100)
    return (words(n//1000) if n >= 2000 else []) + ["ming"] + words(n%1000)

def ordinal(word):
    return word + ("nchi" if word[-1] in "aeiou" else "inchi")

def pack_audio(clip):
    f = np.asarray(clip, dtype=np.float64)
    where = np.flatnonzero(np.abs(f) > 300)
    if len(where) < 300:
        raise ValueError("silent render")
    f = f[max(0, where[0]-800):min(len(f), where[-1]+1250)]
    if not np.all(np.isfinite(f)) or not 800 < len(f) < RATE*5:
        raise ValueError("non-finite or duration failure")
    f *= 21500/np.max(np.abs(f))
    f[:175] *= np.linspace(0,1,175)
    f[-220:] *= np.linspace(1,0,220)
    normalized = f/32767
    return np.rint(np.sign(normalized) * 127 * np.log1p(255*np.abs(normalized))/np.log(256)).astype("int8").tobytes()

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("model_dir", type=Path, help="local path to verified Gapiring v2 model containing edge/")
    ap.add_argument("approved_103_wav", type=Path, help="approved, unmixed 24 kHz mono PCM speech sample")
    ap.add_argument("output", type=Path)
    ap.add_argument("--full-phrases", type=int, default=150)
    args = ap.parse_args()
    for path, expected in MODEL_SHA256.items():
        with (args.model_dir / "edge" / path).open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != expected:
                raise ValueError(f"unexpected model asset hash: {path}")
    if hashlib.sha256(args.approved_103_wav.read_bytes()).hexdigest() != APPROVED_SAMPLE_SHA256:
        raise ValueError("unexpected approved sample hash")
    tts = Gapiring("edge", precision="int8", threads=2, normalize=None, path=args.model_dir)
    bank = {"ready": "Buyurtma tayyor.", "code_ready": "Raqamli buyurtma tayyor.", "dash": "Tire.", "slash": "Qiya chiziq."}
    for token in UNITS[1:] + TENS[1:] + ["yuz", "ming", "nol"]:
        bank[token] = token.capitalize() + "."
        if token != "nol":
            bank[ordinal(token)] = ordinal(token).capitalize() + "."
    for i, value in enumerate(LETTERS):
        bank["letter_" + chr(97+i)] = value.capitalize() + "."
    for n in range(1, args.full_phrases+1):
        v = words(n)
        v[-1] = ordinal(v[-1])
        bank["n_" + str(n)] = " ".join(v).capitalize() + " buyurtma tayyor."
    bank["n_103"] = "Yuz uchinchi buyurtma tayyor."
    with wave.open(str(args.approved_103_wav)) as wf:
        assert (wf.getnchannels(), wf.getsampwidth(), wf.getframerate()) == (1,2,RATE)
        approved = np.frombuffer(wf.readframes(wf.getnframes()), dtype="<i2")
    out = io.BytesIO()
    out.write(b"MTV2" + struct.pack(">H",len(bank)))
    for i, (key, phrase) in enumerate(bank.items()):
        clip = approved if key == "n_103" else tts.speak(phrase, voice="f1", role="operator", seed=18) * 32767
        packed = pack_audio(clip)
        key_bytes = key.encode()
        out.write(bytes([len(key_bytes)]) + key_bytes + struct.pack(">I",len(packed)) + packed)
        if i%15==0:
            print(i, key, flush=True)
    content = out.getvalue()
    args.output.write_bytes(content)
    print("Packed", len(bank), "clips,", len(content), "B,", hashlib.sha256(content).hexdigest())
if __name__ == "__main__":
    main()
