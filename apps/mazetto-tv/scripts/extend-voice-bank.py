"""Extend the approved MTV2 voice bank without altering the existing 1-150 clips."""
import argparse
import hashlib
import importlib.util
import json
import struct
import wave
from pathlib import Path

import numpy as np

source_path = Path(__file__).with_name("render-gapiring.py")
spec = importlib.util.spec_from_file_location("render_gapiring", source_path)
voice = importlib.util.module_from_spec(spec)
spec.loader.exec_module(voice)

APPROVED_BANK_SHA256 = "123c9613c5b56635211bd7c8d98b02112b0bb34eb79fbfe6650ba43e32daf9e5"

def parse_bank(raw):
    if raw[:4] != b"MTV2":
        raise ValueError("wrong bank")
    count = struct.unpack_from(">H", raw, 4)[0]
    pos = 6
    clips = {}
    for _ in range(count):
        key_size = raw[pos]; pos += 1
        key = raw[pos:pos+key_size].decode(); pos += key_size
        size = struct.unpack_from(">I", raw, pos)[0]; pos += 4
        if key in clips or not 0 < size < voice.RATE*5 or pos+size>len(raw):
            raise ValueError("invalid bank entry")
        clips[key] = raw[pos:pos+size]
        pos += size
    if pos != len(raw):
        raise ValueError("trailing bank data")
    return clips

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("model_dir",type=Path)
    parser.add_argument("approved_bank",type=Path)
    parser.add_argument("output",type=Path)
    parser.add_argument("--samples",type=Path)
    args=parser.parse_args()
    for path, exact in voice.MODEL_SHA256.items():
        if hashlib.sha256((args.model_dir/"edge"/path).read_bytes()).hexdigest()!=exact:
            raise ValueError(f"unexpected model asset: {path}")
    raw=args.approved_bank.read_bytes()
    if hashlib.sha256(raw).hexdigest()!=APPROVED_BANK_SHA256:
        raise ValueError("wrong approved 1-150 voice bank")
    original=parse_bank(raw)
    for n in range(1,151):
        if f"n_{n}" not in original: raise ValueError(f"missing original {n}")
    tts=voice.Gapiring("edge",precision="int8",threads=2,normalize=None,path=args.model_dir)
    output=bytearray(b"MTV2"+struct.pack(">H",len(original)+50)+raw[6:])
    manifest=[]
    for n in range(151,201):
        words=voice.words(n); words[-1]=voice.ordinal(words[-1])
        phrase=" ".join(words).capitalize()+" buyurtma tayyor."
        clip=tts.speak(phrase,voice="f1",role="operator",seed=18)*32767
        packed=voice.pack_audio(clip)
        key=f"n_{n}".encode()
        output.extend(bytes([len(key)])+key+struct.pack(">I",len(packed))+packed)
        manifest.append({"number":n,"phrase":phrase,"frames":len(packed),"sha256":hashlib.sha256(packed).hexdigest()})
        if args.samples and n in [151,167,199,200]:
            args.samples.mkdir(exist_ok=True,parents=True)
            comp=np.frombuffer(packed,dtype="int8").astype(np.float64)
            pcm=np.rint(np.sign(comp)*np.expm1(np.abs(comp)*np.log(256)/127)/255*32767).astype("<i2")
            with wave.open(str(args.samples/f"{n}.wav"),"wb") as wf:
                wf.setnchannels(1); wf.setsampwidth(2); wf.setframerate(voice.RATE); wf.writeframes(pcm.tobytes())
        print(n,phrase,len(packed),flush=True)
    final=parse_bank(output)
    if any(final[k]!=original[k] for k in original) or len(final)!=len(original)+50:
        raise ValueError("original bank changed")
    if len(output)>10*1024*1024:
        raise ValueError("bank exceeds 10MiB")
    args.output.write_bytes(output)
    args.output.with_suffix(".json").write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding="utf8")
    print("complete",len(final),len(output),hashlib.sha256(output).hexdigest())

if __name__=="__main__":
    main()
