import {
  generateBarcodeBars,
  RECEIPT_PAPER_PALETTE,
  type ReceiptNote,
  type ReceiptPaperColor,
  type ReceiptStylePreset,
} from '@/lib/receipts'

export interface ReceiptPngExportInput {
  receipt: ReceiptNote
  projectName: string
  paperColor: ReceiptPaperColor
  stylePreset: ReceiptStylePreset
  lines: string[]
  dailyNote?: string | null
}

/** 原生 Canvas 2D 绘制 2× Retina 高清热敏小票 PNG（零第三方截图库） */
export function renderReceiptPngDataUrl(input: ReceiptPngExportInput): string {
  const { receipt, projectName, paperColor, stylePreset, lines, dailyNote } = input
  const palette = RECEIPT_PAPER_PALETTE[paperColor] ?? RECEIPT_PAPER_PALETTE.white
  const width = 340
  const pad = 24
  const lineH = 22
  const noteLines = dailyNote?.trim() ? wrapText(dailyNote.trim(), 22) : []
  const bodyLines = lines.length > 0 ? lines.flatMap((l) => wrapText(l, 24)) : ['（空白小票）']
  const extraPosH = stylePreset === 'retro-pos' ? 42 : stylePreset === 'craft-letterpress' ? 28 : 0
  const noteH = noteLines.length > 0 ? 18 + noteLines.length * 18 : 0
  const barcodeH = receipt.showBarcode ? 52 : 12
  const height = 114 + bodyLines.length * lineH + noteH + extraPosH + barcodeH

  const scale = 2
  const canvas = document.createElement('canvas')
  canvas.width = width * scale
  canvas.height = height * scale
  const ctx = canvas.getContext('2d')!
  ctx.scale(scale, scale)

  // 锯齿纸边主体
  ctx.fillStyle = palette.bg
  ctx.beginPath()
  ctx.moveTo(0, 8)
  for (let x = 0; x < width; x += 12) {
    ctx.lineTo(x + 6, 0)
    ctx.lineTo(x + 12, 8)
  }
  ctx.lineTo(width, height - 8)
  for (let x = width; x > 0; x -= 12) {
    ctx.lineTo(x - 6, height)
    ctx.lineTo(x - 12, height - 8)
  }
  ctx.closePath()
  ctx.fill()

  // 三套版式纸面质感
  if (stylePreset === 'craft-letterpress') {
    ctx.strokeStyle = palette.rule
    ctx.lineWidth = 1
    ctx.strokeRect(12, 16, width - 24, height - 32)
    ctx.strokeRect(16, 20, width - 32, height - 40)
  } else if (stylePreset === 'retro-pos') {
    const grad = ctx.createLinearGradient(0, 0, width, 0)
    grad.addColorStop(0, 'rgba(0,0,0,0.065)')
    grad.addColorStop(0.15, 'rgba(255,255,255,0.12)')
    grad.addColorStop(0.85, 'rgba(0,0,0,0.02)')
    grad.addColorStop(1, 'rgba(0,0,0,0.075)')
    ctx.fillStyle = grad
    ctx.fillRect(0, 8, width, height - 16)
  }

  let y = 38
  ctx.fillStyle = palette.ink
  if (receipt.showTimestamp) {
    const timeStr = receipt.createdAt.slice(11, 16)
    ctx.font = '11px Consolas, "Microsoft YaHei UI", monospace'
    ctx.globalAlpha = 0.65
    ctx.fillText(`${projectName} · ${receipt.noteDate} ${timeStr}`, pad, y)
    ctx.globalAlpha = 1
    y += 24
  }

  if (stylePreset === 'retro-pos') {
    ctx.font = 'bold 10px Consolas, monospace'
    ctx.globalAlpha = 0.72
    const banner = `*** CALENDAR POS · NO.${String(receipt.id).padStart(4, '0')} ***`
    ctx.fillText(banner, pad, y)
    ctx.globalAlpha = 1
    y += 20
  }

  ctx.font = 'bold 16px "Microsoft YaHei UI", sans-serif'
  ctx.fillText(receipt.title || (receipt.kind === 'linked' ? '今日行动小票' : '热敏小票'), pad, y)
  y += 14

  ctx.strokeStyle = palette.rule
  if (stylePreset === 'retro-pos') {
    ctx.beginPath()
    ctx.moveTo(pad, y); ctx.lineTo(width - pad, y)
    ctx.moveTo(pad, y + 3); ctx.lineTo(width - pad, y + 3)
    ctx.stroke()
  } else {
    ctx.setLineDash(stylePreset === 'classic' ? [4, 3] : [])
    ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(width - pad, y); ctx.stroke()
    ctx.setLineDash([])
  }
  y += 24

  ctx.font = '13px Consolas, "Microsoft YaHei UI", monospace'
  for (const line of bodyLines) {
    ctx.fillText(line, pad, y)
    y += lineH
  }

  if (noteLines.length > 0) {
    y += 4
    ctx.strokeStyle = palette.rule
    ctx.setLineDash([3, 3])
    ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(width - pad, y); ctx.stroke()
    ctx.setLineDash([])
    y += 16
    ctx.font = '11.5px "Microsoft YaHei UI", sans-serif'
    ctx.globalAlpha = 0.78
    for (const nl of noteLines) {
      ctx.fillText(nl, pad, y)
      y += 18
    }
    ctx.globalAlpha = 1
  }

  if (stylePreset === 'retro-pos') {
    y += 8
    ctx.font = 'bold 10px Consolas, monospace'
    ctx.globalAlpha = 0.65
    ctx.fillText('THANK YOU · HAVE A PRODUCTIVE DAY', pad, y)
    ctx.globalAlpha = 1
  }

  if (receipt.showBarcode) {
    const code = `RN-${receipt.noteDate.replace(/-/g, '')}-${String(receipt.id).padStart(4, '0')}`
    const { totalWidth, bars } = generateBarcodeBars(code)
    const availW = width - pad * 2
    const scaleX = availW / totalWidth
    const by = height - 56
    ctx.fillStyle = palette.ink
    ctx.globalAlpha = 0.85
    for (const b of bars) {
      ctx.fillRect(pad + b.x * scaleX, by, Math.max(1, b.w * scaleX), 24)
    }
    ctx.font = '10px Consolas, monospace'
    ctx.fillText(code, pad, by + 37)
    ctx.globalAlpha = 1
  }

  return canvas.toDataURL('image/png')
}

function wrapText(text: string, maxChars: number): string[] {
  const out: string[] = []
  let rest = text
  while (rest.length > maxChars) {
    out.push(rest.slice(0, maxChars))
    rest = rest.slice(maxChars)
  }
  if (rest) out.push(rest)
  return out
}
