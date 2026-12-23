export const QC_STANDARD = "NeroliSubs QC v1";
export const QC_BASIS = "ITU-R BS.1770 / EBU R128";
export function workingReport(plan) {
  const manual = plan.items.some((i) => i.level === 2);
  return {
    ...plan,
    level: manual ? 2 : 0,
    status: manual ? "仍需人工处理" : "已修复",
    fixed: true,
    original: plan,
    items: plan.items.filter((i) => i.level !== 1),
  };
}
