const ENGLISH_UNITS = [
  "Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
  "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"
];
const ENGLISH_TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const ENGLISH_INDIAN_SCALES = ["Thousand", "Lakh", "Crore", "Arab", "Kharab", "Neel", "Padma", "Shankh"];
const TAMIL_UNDER_TWENTY = [
  "பூஜ்ஜியம்", "ஒன்று", "இரண்டு", "மூன்று", "நான்கு", "ஐந்து", "ஆறு", "ஏழு", "எட்டு", "ஒன்பது",
  "பத்து", "பதினொன்று", "பன்னிரண்டு", "பதின்மூன்று", "பதினான்கு", "பதினைந்து", "பதினாறு", "பதினேழு", "பதினெட்டு", "பத்தொன்பது"
];
const TAMIL_TENS = ["", "", "இருபது", "முப்பது", "நாற்பது", "ஐம்பது", "அறுபது", "எழுபது", "எண்பது", "தொண்ணூறு"];
const TAMIL_TENS_PREFIXES = ["", "", "இருப", "முப்ப", "நாற்ப", "ஐம்ப", "அறுப", "எழுப", "எண்ப", "தொண்ணூ"];
const TAMIL_TENS_SUFFIXES = ["", "த்தொன்று", "த்திரண்டு", "த்திமூன்று", "த்திநான்கு", "த்தைந்து", "த்தாறு", "த்தேழு", "த்தெட்டு", "த்தொன்பது"];
const TAMIL_NINETIES_SUFFIXES = ["", "ற்றொன்று", "ற்றிரண்டு", "ற்றிமூன்று", "ற்றிநான்கு", "ற்றைந்து", "ற்றாறு", "ற்றேழு", "ற்றெட்டு", "ற்றொன்பது"];
const TAMIL_HUNDREDS = ["", "நூறு", "இருநூறு", "முந்நூறு", "நானூறு", "ஐநூறு", "அறுநூறு", "எழுநூறு", "எண்ணூறு", "தொள்ளாயிரம்"];
const TAMIL_HUNDREDS_PREFIXES = ["", "நூற்று", "இருநூற்று", "முந்நூற்று", "நானூற்று", "ஐநூற்று", "அறுநூற்று", "எழுநூற்று", "எண்ணூற்று", "தொள்ளாயிரத்து"];
const TAMIL_INDIAN_SCALES = ["ஆயிரம்", "லட்சம்", "கோடி", "அரபு", "கராப்", "நீலம்", "பத்மம்", "சங்கு"];

function englishUnderThousand(value) {
  if (value < 20) return ENGLISH_UNITS[value];
  if (value < 100) {
    const remainder = value % 10;
    return `${ENGLISH_TENS[Math.floor(value / 10)]}${remainder ? `-${ENGLISH_UNITS[remainder]}` : ""}`;
  }
  const remainder = value % 100;
  return `${ENGLISH_UNITS[Math.floor(value / 100)]} Hundred${remainder ? ` ${englishUnderThousand(remainder)}` : ""}`;
}

function tamilUnderHundred(value) {
  if (value < 20) return TAMIL_UNDER_TWENTY[value];
  const tens = Math.floor(value / 10);
  const units = value % 10;
  if (!units) return TAMIL_TENS[tens];
  const suffixes = tens === 9 ? TAMIL_NINETIES_SUFFIXES : TAMIL_TENS_SUFFIXES;
  return `${TAMIL_TENS_PREFIXES[tens]}${suffixes[units]}`;
}

function tamilUnderThousand(value) {
  if (value < 100) return tamilUnderHundred(value);
  const hundreds = Math.floor(value / 100);
  const remainder = value % 100;
  return remainder
    ? `${TAMIL_HUNDREDS_PREFIXES[hundreds]} ${tamilUnderHundred(remainder)}`
    : TAMIL_HUNDREDS[hundreds];
}

function indianNumberGroups(value) {
  const groups = [{ value: value % 1000, scale: "", tamilScale: "" }];
  let remainder = Math.floor(value / 1000);
  ENGLISH_INDIAN_SCALES.forEach((scale, index) => {
    groups.push({ value: remainder % 100, scale, tamilScale: TAMIL_INDIAN_SCALES[index] });
    remainder = Math.floor(remainder / 100);
  });
  if (remainder > 0) return null;
  return groups.filter((group) => group.value > 0).reverse();
}

export function amountInWords(value) {
  const amount = Number(value);
  const totalPaise = Math.round(amount * 100);
  if (!Number.isFinite(amount) || amount < 0 || !Number.isSafeInteger(totalPaise)) {
    return { english: "—", tamil: "—" };
  }

  const rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;
  const groups = indianNumberGroups(rupees);
  if (!groups) return { english: "—", tamil: "—" };

  const englishRupees = groups.length
    ? groups.map(({ value: groupValue, scale }) => `${englishUnderThousand(groupValue)}${scale ? ` ${scale}` : ""}`).join(" ")
    : "Zero";
  const tamilRupees = groups.length
    ? groups.map(({ value: groupValue, scale, tamilScale }) => `${groupValue === 1 ? "ஒரு" : tamilUnderThousand(groupValue)}${scale ? ` ${tamilScale}` : ""}`).join(", ")
    : "பூஜ்ஜியம்";
  const english = `Rupees ${englishRupees}${paise ? ` and ${englishUnderThousand(paise)} Paise` : ""} Only`;
  const tamil = `${tamilRupees} ரூபாய்${paise ? ` மற்றும் ${tamilUnderThousand(paise)} பைசா` : ""} மட்டும்`;

  return { english, tamil };
}
