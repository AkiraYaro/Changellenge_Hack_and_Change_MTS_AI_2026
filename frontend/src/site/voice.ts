import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Голос средствами браузера (Web Speech API): распознавание и озвучивание.
 * Моделей и зависимостей нет. Распознавание работает в Chrome, Edge и Safari; в Firefox его нет.
 */

// ---------- Типы Web Speech API, которых нет в стандартной библиотеке TypeScript ----------

interface RecognitionAlternative {
  transcript: string
}

interface RecognitionResult {
  isFinal: boolean
  0: RecognitionAlternative
}

interface RecognitionEvent {
  resultIndex: number
  results: { length: number; [index: number]: RecognitionResult }
}

interface RecognitionErrorEvent {
  error: string
}

interface Recognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  onresult: ((event: RecognitionEvent) => void) | null
  onerror: ((event: RecognitionErrorEvent) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}

type RecognitionConstructor = new () => Recognition

function recognitionConstructor(): RecognitionConstructor | null {
  if (typeof window === 'undefined') return null
  const scope = window as unknown as {
    SpeechRecognition?: RecognitionConstructor
    webkitSpeechRecognition?: RecognitionConstructor
  }
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null
}

const INPUT_ERRORS: Record<string, string> = {
  'not-allowed': 'Нет доступа к микрофону. Разрешите его в настройках браузера или напишите вопрос',
  'service-not-allowed': 'Браузер запретил распознавание речи. Напишите вопрос',
  'audio-capture': 'Микрофон не найден. Напишите вопрос',
  network: 'Распознаванию речи нужна сеть. Напишите вопрос',
  'no-speech': 'Не расслышал. Нажмите микрофон и повторите',
}

// ---------- Голосовой ввод ----------

export interface SpeechInput {
  supported: boolean
  listening: boolean
  /** Текст, распознанный к этому моменту (вместе с ещё не окончательной частью). */
  interim: string
  error: string
  start: () => void
  /** Закончить фразу и отдать распознанное. */
  stop: () => void
  /** Прервать без отправки. */
  cancel: () => void
}

/** onFinal вызывается один раз по окончании фразы с непустым текстом. */
export function useSpeechInput(onFinal: (text: string) => void): SpeechInput {
  const [supported] = useState(() => recognitionConstructor() !== null)
  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const [error, setError] = useState('')

  const recognition = useRef<Recognition | null>(null)
  const discard = useRef(false)
  const handler = useRef(onFinal)
  handler.current = onFinal

  const start = useCallback(() => {
    const Constructor = recognitionConstructor()
    if (!Constructor || recognition.current) return

    const instance = new Constructor()
    instance.lang = 'ru-RU'
    instance.continuous = false
    instance.interimResults = true
    instance.maxAlternatives = 1

    let finalText = ''
    let failed = false
    discard.current = false

    instance.onresult = (event) => {
      let pending = ''
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]
        if (result.isFinal) finalText += result[0].transcript
        else pending += result[0].transcript
      }
      setInterim((finalText + pending).trim())
    }

    instance.onerror = (event) => {
      if (event.error === 'aborted') return
      failed = true
      setError(INPUT_ERRORS[event.error] ?? 'Не удалось распознать речь. Напишите вопрос')
    }

    instance.onend = () => {
      recognition.current = null
      setListening(false)
      setInterim('')
      const text = finalText.trim()
      if (!discard.current && !failed && text) handler.current(text)
    }

    try {
      instance.start()
    } catch {
      setError('Не удалось включить микрофон. Напишите вопрос')
      return
    }
    recognition.current = instance
    setError('')
    setInterim('')
    setListening(true)
  }, [])

  const stop = useCallback(() => recognition.current?.stop(), [])

  const cancel = useCallback(() => {
    discard.current = true
    recognition.current?.abort()
  }, [])

  useEffect(
    () => () => {
      discard.current = true
      recognition.current?.abort()
    },
    [],
  )

  return { supported, listening, interim, error, start, stop, cancel }
}

// ---------- Озвучивание ----------

/** Сокращения, которые синтезатор читает по буквам или пропускает. */
const SPOKEN: [RegExp, string][] = [
  [/https?:\/\/\S+/g, ''],
  [/[*_#`>|]+/g, ' '],
  [/кВт\s?[·⋅]?\s?ч(?![а-яё])/g, 'киловатт-час'],
  [/МВт\s?[·⋅]?\s?ч(?![а-яё])/g, 'мегаватт-час'],
  [/кВт/g, 'киловатт'],
  [/МВт/g, 'мегаватт'],
  [/МВА/g, 'мегавольт-ампер'],
  [/кВА/g, 'киловольт-ампер'],
  [/кВ(?![а-яА-Я])/g, 'киловольт'],
  [/₽|руб\./g, 'рублей'],
  [/млн/g, 'миллионов'],
  [/тыс\./g, 'тысяч'],
  [/т\.\s?д\./g, 'так далее'],
  [/т\.\s?е\./g, 'то есть'],
  [/\s+/g, ' '],
]

const CHUNK_LIMIT = 220

/** Делит текст на фразы: длинные высказывания Chrome обрывает примерно на пятнадцатой секунде. */
export function speechChunks(text: string): string[] {
  let value = text
  for (const [pattern, replacement] of SPOKEN) value = value.replace(pattern, replacement)
  const sentences = value.match(/[^.!?…]+[.!?…]*/g) ?? []
  const chunks: string[] = []
  for (const sentence of sentences) {
    let rest = sentence.trim()
    while (rest.length > CHUNK_LIMIT) {
      const cut = rest.lastIndexOf(' ', CHUNK_LIMIT)
      const at = cut > 40 ? cut : CHUNK_LIMIT
      chunks.push(rest.slice(0, at).trim())
      rest = rest.slice(at).trim()
    }
    if (rest) chunks.push(rest)
  }
  return chunks
}

function pickRussianVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const russian = voices.filter((voice) => voice.lang.toLowerCase().replace('_', '-').startsWith('ru'))
  if (russian.length === 0) return null
  // естественные голоса Edge и сетевой голос Chrome звучат заметно лучше системного
  const rank = (voice: SpeechSynthesisVoice) =>
    (/natural|neural/i.test(voice.name) ? 4 : 0) + (/google/i.test(voice.name) ? 2 : 0) + (voice.default ? 1 : 0)
  return [...russian].sort((a, b) => rank(b) - rank(a))[0]
}

export interface SpeechOutput {
  supported: boolean
  /** Найден ли русский голос. До загрузки списка голосов — null. */
  hasVoice: boolean | null
  speaking: boolean
  speak: (text: string) => void
  stop: () => void
}

export function useSpeechOutput(): SpeechOutput {
  const [supported] = useState(() => typeof window !== 'undefined' && 'speechSynthesis' in window)
  const [voice, setVoice] = useState<SpeechSynthesisVoice | null>(null)
  const [hasVoice, setHasVoice] = useState<boolean | null>(null)
  const [speaking, setSpeaking] = useState(false)
  // номер текущего высказывания: события прерванной речи не должны менять состояние
  const run = useRef(0)

  useEffect(() => {
    if (!supported) return
    const synthesis = window.speechSynthesis
    const load = () => {
      const voices = synthesis.getVoices()
      if (voices.length === 0) return
      const chosen = pickRussianVoice(voices)
      setVoice(chosen)
      setHasVoice(chosen !== null)
    }
    load()
    synthesis.addEventListener('voiceschanged', load)
    return () => {
      synthesis.removeEventListener('voiceschanged', load)
      run.current++
      synthesis.cancel()
    }
  }, [supported])

  const stop = useCallback(() => {
    if (!supported) return
    run.current++
    window.speechSynthesis.cancel()
    setSpeaking(false)
  }, [supported])

  const speak = useCallback(
    (text: string) => {
      if (!supported) return
      const synthesis = window.speechSynthesis
      const mine = ++run.current
      synthesis.cancel()
      const chunks = speechChunks(text)
      if (chunks.length === 0) {
        setSpeaking(false)
        return
      }
      setSpeaking(true)
      chunks.forEach((chunk, index) => {
        const utterance = new SpeechSynthesisUtterance(chunk)
        utterance.lang = voice?.lang ?? 'ru-RU'
        if (voice) utterance.voice = voice
        utterance.rate = 1.05
        const last = index === chunks.length - 1
        utterance.onend = () => {
          if (last && mine === run.current) setSpeaking(false)
        }
        utterance.onerror = () => {
          if (mine === run.current) {
            run.current++
            synthesis.cancel()
            setSpeaking(false)
          }
        }
        synthesis.speak(utterance)
      })
    },
    [supported, voice],
  )

  return { supported, hasVoice, speaking, speak, stop }
}
