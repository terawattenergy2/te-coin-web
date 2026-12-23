export const commissionProblems = {
  'missing-cost': 'ไม่พบต้นทุน',
  'missing-tier': 'ไม่พบช่องราคาที่นำมาคิดค่าคอมมิชชัน',
  'no-price-match': 'ราคาขายไม่ตรงกับทุกไฟล์',
  other: 'อื่น ๆ',
  resolved: 'แก้ไขเรียบร้อยแล้ว',
};

export function commissionProblemText(entry) {
  return entry ? [commissionProblems[entry.problem], entry.details].filter(Boolean).join(' · ') : '';
}
