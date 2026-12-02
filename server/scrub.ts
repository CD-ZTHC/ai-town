// 错误信息脱敏：日志与面板里显示模型服务的报错之前，去掉其中的密钥片段
/** 错误信息脱敏：去掉密钥原文，以及 sk-… / Bearer … / key=… 这类片段 */
export function scrub(text: unknown, secrets: Array<string | null | undefined> = []): string {
  let s = String(text || '');
  for (const k of secrets) if (k && k.length >= 4) s = s.split(k).join('***');
  return s
    .replace(/\b(sk|pk|rk|ak)-[A-Za-z0-9_\-]{6,}/g, '$1-***')
    .replace(/(Bearer\s+)[A-Za-z0-9._\-]{6,}/gi, '$1***')
    .replace(/((?:api[_-]?key|key|token)["'=:\s]+)[A-Za-z0-9._\-]{8,}/gi, '$1***');
}
