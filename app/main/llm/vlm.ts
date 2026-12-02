/**
 * 课表 AI 核验 / 多模态兜底（9 号分支，SPEC-TT-4、TT-7）：实现 8 号留的 VlmFn。
 * 把课表图片（导入会话里校正好的 normalized.jpg）和 VLM_PROMPT 发给通义千问 VL，返回模型原文，由 ImportService 用 parseVlmJson 检查。
 *
 * 只有用户在设置里同意并打开 AI 核验（或在「没认出来」页确认上传这一张）时 ImportService 才会调它（SPEC-0-3 的例外）。
 * 日志由 LlmClient 记（purpose = vlm，只有模型、耗时、字数）；图片内容不进日志。
 * 这个文件不引用 electron。
 */
import { readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { VLM_PROMPT } from '@shared/timetable-import'
import type { LlmClient } from './client'
import { attemptText } from './client'

/** 等 VL 模型多久（ImportService 自己另有 90 秒的总超时） */
export const VLM_CALL_TIMEOUT_MS = 85_000

const MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.bmp': 'image/bmp' }

export function makeVlm(llm: Pick<LlmClient, 'chat'>, readFile: (p: string) => Buffer = readFileSync) {
  return async (imagePath: string): Promise<unknown> => {
    const mime = MIME[extname(imagePath).toLowerCase()] ?? 'image/jpeg'
    const url = `data:${mime};base64,${readFile(imagePath).toString('base64')}`
    const r = await llm.chat({
      purpose: 'vlm',
      kind: 'vl',
      stream: false,
      timeoutMs: VLM_CALL_TIMEOUT_MS,
      temperature: 0,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url } },
            { type: 'text', text: VLM_PROMPT },
          ],
        },
      ],
    })
    if (!r.ok) {
      const last = r.attempts[r.attempts.length - 1]
      throw new Error(last ? `通义千问：${attemptText(last, VLM_CALL_TIMEOUT_MS)}` : '没有可用的模型')
    }
    return r.text
  }
}
