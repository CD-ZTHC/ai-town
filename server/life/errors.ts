// 生活系统的错误：带 HTTP 状态，路由层转成 HttpError
export class LifeError extends Error { status: number; constructor(msg: string, status = 400) { super(msg); this.status = status; } }
