# Elige la mejor toma de una frase narrada por IA: transcribe cada toma con faster-whisper (local)
# y la compara con el texto que debía decir. Carga el modelo UNA vez para todas las tomas.
# Uso: python -I pick_take.py --text "<frase>" --lang es --model base --output scores.json toma1.wav toma2.wav ...
# Salida JSON: [{"file":..., "heard":..., "match":0..1, "logprob":..., "score":...}, ...]
import argparse, json, os, re, subprocess, sys, unicodedata
from difflib import SequenceMatcher


_U = 'cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiuno veintidos veintitres veinticuatro veinticinco veintiseis veintisiete veintiocho veintinueve'.split()
_D = {3: 'treinta', 4: 'cuarenta', 5: 'cincuenta', 6: 'sesenta', 7: 'setenta', 8: 'ochenta', 9: 'noventa'}
_C = {1: 'ciento', 2: 'doscientos', 3: 'trescientos', 4: 'cuatrocientos', 5: 'quinientos', 6: 'seiscientos', 7: 'setecientos', 8: 'ochocientos', 9: 'novecientos'}


def num_es(n):
    # Whisper escribe "20%" donde la voz dijo "veinte por ciento": se pasa todo a palabras para comparar
    if n < 30: return _U[n]
    if n < 100: return _D[n // 10] + ('' if n % 10 == 0 else ' y ' + _U[n % 10])
    if n == 100: return 'cien'
    if n < 1000: return _C[n // 100] + ('' if n % 100 == 0 else ' ' + num_es(n % 100))
    if n < 1000000:
        k, r = divmod(n, 1000)
        return ('mil' if k == 1 else num_es(k) + ' mil') + ('' if r == 0 else ' ' + num_es(r))
    return str(n)


def norm(s):
    s = s.lower().replace('%', ' por ciento ')
    s = re.sub(r'(?<=\d)[.,](?=\d{3}\b)', '', s)  # 1.000 -> 1000
    s = re.sub(r'\d+', lambda m: ' ' + num_es(int(m.group())) + ' ', s)
    s = unicodedata.normalize('NFD', s)
    s = ''.join(c for c in s if unicodedata.category(c) != 'Mn')
    return re.sub(r'[^a-z0-9ñ ]+', ' ', s).split()


def load_audio(path):
    import numpy as np
    ff = os.environ.get('CAPLIS_FFMPEG', 'ffmpeg')
    raw = subprocess.run([ff, '-v', 'error', '-i', path, '-ac', '1', '-ar', '16000', '-f', 's16le', '-'],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.int16).astype('float32') / 32768.0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--text')
    ap.add_argument('--batch', help='JSON [{file,text}]: revisa cada archivo contra SU texto (Narrar yo)')
    ap.add_argument('--lang', default='es')
    ap.add_argument('--model', default='base')
    ap.add_argument('--output', required=True)
    ap.add_argument('files', nargs='*')
    a = ap.parse_args()
    from faster_whisper import WhisperModel
    model = WhisperModel(a.model, device='cpu', compute_type='int8')
    if a.batch:
        jobs = json.load(open(a.batch, encoding='utf-8'))
    else:
        jobs = [{'file': f, 'text': a.text} for f in a.files]
    out = []
    for job in jobs:
        f, want = job['file'], norm(job['text'])
        segs, _ = model.transcribe(load_audio(f), language=None if a.lang == 'auto' else a.lang,
                                   beam_size=1, vad_filter=False, condition_on_previous_text=False)
        segs = list(segs)
        heard = ' '.join(s.text.strip() for s in segs)
        match = SequenceMatcher(None, want, norm(heard)).ratio()
        lp = sum(s.avg_logprob for s in segs) / len(segs) if segs else -5.0
        # la fidelidad al texto manda; la seguridad de Whisper (logprob) desempata: una toma
        # con palabras comidas o balbuceos suele salir con logprob más bajo
        out.append({'file': f, 'heard': heard, 'match': round(match, 3), 'logprob': round(lp, 3),
                    'score': round(match + 0.05 * max(-2.0, lp), 4)})
        print(f'TAKE {os.path.basename(f)} match={match:.2f}', file=sys.stderr, flush=True)
    with open(a.output, 'w', encoding='utf-8') as fh:
        json.dump(out, fh, ensure_ascii=False)


if __name__ == '__main__':
    main()
