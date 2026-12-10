import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChangeEvent, ClipboardEvent, DragEvent } from 'react'
import { attachmentUrl, describeUploadError, uploadAttachment } from './api'
import type { Attachment } from './types'
import './attachments.css'

/** Вложения чата: загрузка при выборе, чипы над полем ввода, показ в ленте и в кабинете. Общий для /chat и мини-чата витрины. */

export const MAX_FILES = 3
export const MAX_BYTES = 5 * 1024 * 1024
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif']
const DOCUMENT_EXT = ['pdf', 'txt', 'csv', 'md', 'docx', 'xlsx']
export const ACCEPT = [...IMAGE_EXT, ...DOCUMENT_EXT].map((ext) => `.${ext}`).join(',')

const extensionOf = (name: string) => {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} КБ`
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} МБ`
}

function validate(file: File): string | null {
  const ext = extensionOf(file.name)
  if (!IMAGE_EXT.includes(ext) && !DOCUMENT_EXT.includes(ext)) {
    return ext
      ? `Формат .${ext} не поддерживается. Подойдут картинки, PDF, TXT, CSV, MD, DOCX и XLSX`
      : 'Тип файла не поддерживается. Подойдут картинки, PDF, TXT, CSV, MD, DOCX и XLSX'
  }
  if (file.size === 0) return 'Файл пустой'
  if (file.size > MAX_BYTES) return 'Файл больше 5 МБ'
  return null
}

export interface DraftAttachment {
  key: string
  name: string
  size: number
  kind: 'image' | 'document'
  preview?: string
  status: 'uploading' | 'ready' | 'error'
  attachment?: Attachment
  error?: string
}

let draftCounter = 0

/** Черновые вложения сообщения: привязаны к сессии, при её смене сбрасываются. */
export function useAttachments(sessionId: string | null) {
  const [items, setItems] = useState<DraftAttachment[]>([])
  const [notice, setNotice] = useState('')
  const itemsRef = useRef(items)
  itemsRef.current = items
  const sessionRef = useRef(sessionId)
  sessionRef.current = sessionId
  const epoch = useRef(0)

  const revoke = (list: DraftAttachment[]) => {
    for (const item of list) if (item.preview) URL.revokeObjectURL(item.preview)
  }

  const clear = useCallback(() => {
    revoke(itemsRef.current)
    itemsRef.current = []
    setItems([])
    setNotice('')
  }, [])

  // новый диалог: черновики прежней сессии не уходят в чужое сообщение
  useEffect(() => {
    epoch.current++
    clear()
  }, [sessionId, clear])

  useEffect(() => () => revoke(itemsRef.current), [])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 6000)
    return () => window.clearTimeout(timer)
  }, [notice])

  const patch = useCallback((key: string, change: Partial<DraftAttachment>) => {
    setItems((list) => list.map((item) => (item.key === key ? { ...item, ...change } : item)))
  }, [])

  const add = useCallback(
    (input: FileList | File[]) => {
      const files = Array.from(input)
      if (files.length === 0) return
      const sid = sessionRef.current
      if (!sid) {
        setNotice('Консультант ещё подключается, попробуйте через секунду')
        return
      }
      const mine = epoch.current
      let free = MAX_FILES - itemsRef.current.filter((item) => item.status !== 'error').length
      let errors = itemsRef.current.filter((item) => item.status === 'error').length
      let overflow = false
      const created: DraftAttachment[] = []
      for (const file of files) {
        const problem = validate(file)
        const kind = IMAGE_EXT.includes(extensionOf(file.name)) ? 'image' : 'document'
        if (problem) {
          if (errors >= MAX_FILES) {
            overflow = true
            continue
          }
          errors++
          created.push({ key: `a${++draftCounter}`, name: file.name, size: file.size, kind, status: 'error', error: problem })
          continue
        }
        if (free <= 0) {
          overflow = true
          continue
        }
        free--
        const draft: DraftAttachment = {
          key: `a${++draftCounter}`,
          name: file.name,
          size: file.size,
          kind,
          preview: kind === 'image' ? URL.createObjectURL(file) : undefined,
          status: 'uploading',
        }
        created.push(draft)
        uploadAttachment(sid, file).then(
          (attachment) => {
            if (epoch.current === mine) patch(draft.key, { status: 'ready', attachment })
          },
          (error: unknown) => {
            if (epoch.current === mine) patch(draft.key, { status: 'error', error: describeUploadError(error) })
          },
        )
      }
      if (created.length > 0) {
        itemsRef.current = [...itemsRef.current, ...created]
        setItems(itemsRef.current)
      }
      if (overflow) setNotice(`К сообщению можно приложить не больше ${MAX_FILES} файлов`)
    },
    [patch],
  )

  const remove = useCallback((key: string) => {
    const gone = itemsRef.current.find((item) => item.key === key)
    if (gone) revoke([gone])
    itemsRef.current = itemsRef.current.filter((item) => item.key !== key)
    setItems(itemsRef.current)
  }, [])

  const ready = items.flatMap((item) => (item.status === 'ready' && item.attachment ? [item.attachment] : []))
  return {
    items,
    notice,
    add,
    remove,
    clear,
    ready,
    uploading: items.some((item) => item.status === 'uploading'),
    /** Достигнут предел файлов в сообщении. */
    full: items.filter((item) => item.status !== 'error').length >= MAX_FILES,
  }
}

export type Attachments = ReturnType<typeof useAttachments>

/** Перетаскивание файлов на область чата: свойства для контейнера и признак «файл над областью». */
export function useFileDrop(onFiles: (files: File[]) => void) {
  const [dragging, setDragging] = useState(false)
  const depth = useRef(0)
  const handler = useRef(onFiles)
  handler.current = onFiles

  useEffect(() => {
    const reset = () => {
      depth.current = 0
      setDragging(false)
    }
    window.addEventListener('drop', reset)
    window.addEventListener('dragend', reset)
    // отменённое перетаскивание не оставляет подсветку: любое нажатие её снимает
    window.addEventListener('pointerdown', reset)
    return () => {
      window.removeEventListener('drop', reset)
      window.removeEventListener('dragend', reset)
      window.removeEventListener('pointerdown', reset)
    }
  }, [])

  const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files')

  const dropProps = {
    onDragEnter: (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      depth.current++
      setDragging(true)
    },
    onDragOver: (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
    },
    onDragLeave: (event: DragEvent) => {
      if (!hasFiles(event)) return
      depth.current = Math.max(0, depth.current - 1)
      if (depth.current === 0) setDragging(false)
    },
    onDrop: (event: DragEvent) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      depth.current = 0
      setDragging(false)
      handler.current(Array.from(event.dataTransfer.files))
    },
  }
  return { dragging, dropProps }
}

/** Вставка файлов из буфера обмена в поле ввода: текст при этом остаётся обычной вставкой. */
export function pasteFiles(event: ClipboardEvent, add: (files: File[]) => void) {
  const files = Array.from(event.clipboardData?.files ?? [])
  if (files.length === 0) return
  if (!event.clipboardData.getData('text/plain')) event.preventDefault()
  add(files)
}

const PaperclipIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48" />
  </svg>
)

const FileIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5M9 13h6M9 17h4" />
  </svg>
)

const CrossIcon = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false">
    <path d="M6 6l12 12M18 6 6 18" />
  </svg>
)

/** Скрепка и скрытое поле выбора файлов. */
export function AttachButton({
  onFiles,
  disabled,
  className = '',
}: {
  onFiles: (files: File[]) => void
  disabled?: boolean
  className?: string
}) {
  const input = useRef<HTMLInputElement>(null)
  const change = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) onFiles(Array.from(event.target.files))
    event.target.value = ''
  }
  return (
    <>
      <button
        type="button"
        className={`attach-btn ${className}`}
        aria-label="Прикрепить файл"
        title="Прикрепить файл"
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        <PaperclipIcon />
      </button>
      <input ref={input} type="file" multiple accept={ACCEPT} hidden tabIndex={-1} onChange={change} />
    </>
  )
}

/** Имя файла с обрезкой в середине: расширение остаётся видимым. */
function FileName({ name }: { name: string }) {
  const ext = extensionOf(name)
  const cut = ext ? name.length - ext.length - 1 : name.length
  return (
    <span className="attach-name" title={name}>
      <span className="attach-name__stem">{name.slice(0, cut)}</span>
      {ext && <span className="attach-name__ext">{name.slice(cut)}</span>}
    </span>
  )
}

/** Чипы над полем ввода: превью или значок, имя, размер, состояние загрузки, кнопка «Убрать». */
export function AttachmentTray({ attachments }: { attachments: Attachments }) {
  const { items, notice, remove } = attachments
  if (items.length === 0 && !notice) return null
  return (
    <div className="attach-tray">
      {items.length > 0 && (
        <ul className="attach-chips" aria-label="Прикреплённые файлы">
          {items.map((item) => (
            <li key={item.key} className={`attach-chip attach-chip--${item.status}`}>
              <span className="attach-chip__tile" aria-hidden="true">
                {item.preview ? <img src={item.preview} alt="" /> : <FileIcon />}
                {item.status === 'uploading' && <span className="attach-spin" />}
              </span>
              <span className="attach-chip__body">
                <FileName name={item.name} />
                <span className="attach-chip__meta" role={item.status === 'error' ? 'alert' : undefined}>
                  {item.status === 'uploading'
                    ? 'Загружается…'
                    : item.status === 'error'
                      ? item.error
                      : `${extensionOf(item.name).toUpperCase()} · ${formatSize(item.size)}`}
                </span>
              </span>
              <button type="button" className="attach-chip__remove" aria-label={`Убрать ${item.name}`} onClick={() => remove(item.key)}>
                <CrossIcon />
              </button>
            </li>
          ))}
        </ul>
      )}
      {notice && (
        <p className="attach-notice" role="status">
          {notice}
        </p>
      )}
    </div>
  )
}

/** Подсветка зоны сброса: поверх чата, пока над ним файл. */
export function DropOverlay({ show, page = false }: { show: boolean; page?: boolean }) {
  if (!show) return null
  return (
    <div className={`drop-overlay${page ? ' drop-overlay--page' : ''}`} aria-hidden="true">
      <div className="drop-overlay__box">
        <span className="drop-overlay__icon">
          <PaperclipIcon />
        </span>
        <strong>Отпустите, чтобы прикрепить</strong>
        <span>Картинки, PDF, текстовые файлы и таблицы до 5 МБ, не больше {MAX_FILES} файлов</span>
      </div>
    </div>
  )
}

function Thumb({ href, attachment }: { href: string; attachment: Attachment }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <DocChip href={href} attachment={attachment} />
  return (
    <a className="attach-thumb" href={href} target="_blank" rel="noopener noreferrer" title={attachment.name}>
      <img src={href} alt={attachment.name} loading="lazy" onError={() => setFailed(true)} />
    </a>
  )
}

function DocChip({ href, attachment }: { href: string; attachment: Attachment }) {
  const ext = extensionOf(attachment.name).toUpperCase()
  return (
    <a className="attach-doc" href={href} download={attachment.name} title={`Скачать ${attachment.name}`}>
      <FileIcon />
      <FileName name={attachment.name} />
      <span className="attach-doc__meta">
        {ext && `${ext} · `}
        {formatSize(attachment.size)}
      </span>
    </a>
  )
}

/** Вложения реплики: картинки миниатюрами со ссылкой на полный размер, документы чипами со скачиванием. */
export function AttachmentList({ sessionId, attachments }: { sessionId: string; attachments?: Attachment[] }) {
  if (!attachments || attachments.length === 0) return null
  return (
    <div className="attach-list">
      {attachments.map((attachment) => {
        const href = attachmentUrl(sessionId, attachment.id)
        return attachment.kind === 'image' ? (
          <Thumb key={attachment.id} href={href} attachment={attachment} />
        ) : (
          <DocChip key={attachment.id} href={href} attachment={attachment} />
        )
      })}
    </div>
  )
}
