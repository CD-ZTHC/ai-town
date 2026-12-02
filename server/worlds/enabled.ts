// 启用的官方世界包（WORLDS_ENABLED）：世界由管理员决定开哪些；默认只有云溪镇。
// worlds/ 里的其他世界包（夜巡、破晓远征……）保留为可加载的包，管理员把它们加进列表、重启后才登记和运行。

/** 按 worlds/ 里实际存在的世界包过滤启用列表；unknown 是列表里写了但没有对应包的 */
export function enabledOfficial(available: string[], wanted: readonly string[]): { ids: string[]; unknown: string[] } {
  const have = new Set(available);
  const ids = [...new Set(wanted)].filter((id) => have.has(id));
  return { ids, unknown: wanted.filter((id) => !have.has(id)) };
}
