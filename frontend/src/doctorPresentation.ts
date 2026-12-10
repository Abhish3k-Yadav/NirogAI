export function getSpecialtyEmoji(specialty: string): string {
  const value = specialty.toLowerCase();
  if (/cardio|heart/.test(value)) return '🫀';
  if (/neurolog|neurosurg/.test(value)) return '🧠';
  if (/orthop|bone/.test(value)) return '🦴';
  if (/radiation|radiolog/.test(value)) return '🩻';
  if (/oncolog|cancer/.test(value)) return '🎗️';
  if (/obstetric|gyn|matern/.test(value)) return '🤰';
  if (/liver|hepat|transplant/.test(value)) return '🧬';
  if (/nephro|kidney/.test(value)) return '💧';
  return '🩺';
}
