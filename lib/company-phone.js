// The company's own phone numbers (SX-4): read the way an admin types them, checked by their
// digits, and written the way a visitor sees them when they press Call. Used by the admin's
// Company details screen (the preview) and by the contact box, which refuses a number with
// digits missing. Holds no number itself: the numbers live only in the data folder.

/**
 * A number as typed: "0911 234 567", "+251911234567", "251 11 123 4567", "+44 20 ...".
 * { shown: '+251 911 234 567', problem: '' } when it can be dialled, or { shown: '', problem:
 * 'what is wrong, in words' }. An Ethiopian number has 9 digits after +251 (a mobile starts with 9
 * or 7); a number from elsewhere needs its country code and 8 to 15 digits in all.
 */
export function companyPhone(typed) {
  const text = String(typed ?? '').trim(), digits = text.replace(/\D/g, '');
  if (!digits) return { shown: '', problem: 'Type the number.' };
  if (/[^\d\s+().\-/]/.test(text)) return { shown: '', problem: 'Use only digits, spaces and + in a phone number.' };
  const international = /^\+/.test(text) || digits.startsWith('00');
  let national = '';
  if (international) {
    const full = digits.startsWith('00') ? digits.slice(2) : digits;
    if (!full.startsWith('251')) {
      if (full.length < 8 || full.length > 15) return { shown: '', problem: `This number has ${full.length} digits with its country code; a phone number has 8 to 15.` };
      return { shown: text.replace(/^00/, '+').replace(/\s+/g, ' '), problem: '' }; // as typed: we do not know every country's grouping
    }
    national = full.slice(3).replace(/^0(?=\d{9}$)/, ''); // "+251 (0)9...", written by many
  } else if (/^0\d+$/.test(digits)) national = digits.slice(1);
  else if (digits.startsWith('251') && digits.length > 9) national = digits.slice(3);
  else if (/^[79]\d{8}$/.test(digits)) national = digits;
  else return { shown: '', problem: 'Start with +251 (or 0, the local way) so the number can be dialled from abroad.' };
  if (national.length !== 9) {
    return { shown: '', problem: `This number has ${national.length} ${national.length === 1 ? 'digit' : 'digits'} after +251; a number in Ethiopia has 9.` };
  }
  const shown = /^[79]/.test(national)
    ? `+251 ${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}` // a mobile: +251 911 234 567
    : `+251 ${national.slice(0, 2)} ${national.slice(2, 5)} ${national.slice(5)}`; // a fixed line: +251 11 123 4567
  return { shown, problem: '' };
}
