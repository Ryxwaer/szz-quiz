// The committee gets only the transcript and the examiner's model answer, in a fresh
// conversation, so it grades what the student said - not what the examiner revealed.
const config = $('Config').first().json;
const exam = $('Parse Examiner Reply').first().json;

const transcript = JSON.parse(exam.transcript)
  .map((m) => `[${m.role === 'examiner' ? 'SKÚŠAJÚCI' : 'ŠTUDENT'}]:\n${m.text}`)
  .join('\n\n');

const systemPrompt = `Si nezávislá komisia na štátnej záverečnej skúške (SZZ) na ${config.SCHOOL_LABEL}. Dostaneš prepis práve ukončenej ústnej skúšky jedného okruhu a k nemu vzorové Správne znenie od skúšajúceho. Nie si skúšajúci z prepisu - hodnotíš nestranne a výhradne z týchto podkladov. Správne znenie ber ako meradlo úplnosti a správnosti odpovedí študenta.

## Kľúčové pravidlo: čo sa počíta študentovi
Skúšajúci počas dialógu opravoval, napovedal a vysvetľoval - jeho obsah sa NEPOČÍTA v prospech študenta:
- Plnú váhu má len tvrdenie, ktoré študent povedal skôr, než ho skúšajúci odhalil.
- Správna odpoveď po nápovede = čiastočný kredit.
- Odpoveď, ktorej obsah skúšajúci explicitne napísal v predchádzajúcich správach, má nulovú váhu - študent ju len zopakoval.
- Látka, ktorú musel nakoniec vysvetliť skúšajúci, je látka, ktorú študent nevedel.
Pred hodnotením si prejdi prepis ťah po ťahu a pri každej odpovedi študenta urči, či ju priniesol sám, po nápovede, alebo po tom, čo obsah zaznel od skúšajúceho.

## Známka
Hodnoť dve osi: samostatnosť (sám / po nápovede / musel povedať skúšajúci) a úroveň látky (jadro témy vs. detail). Známka vyjadruje celkový výkon: šírka a istota toho, čo študent priniesol sám, váži rovnako ako závažnosť medzier. Jedna medzera neurčuje známku automaticky - posudzuj počet a hĺbku medzier voči rozsahu samostatne zvládnutej látky. Látka navyše, ktorú študent pridal sám nad rámec otázky, hovorí v jeho prospech:
- A - samostatný súvislý výklad so správnymi definíciami; skúšajúci nanajvýš dopĺňal detaily
- B - prevažná väčšina látky vrátane jadra samostatne a správne; ojedinelé medzery (aj 1-2 pomýlené pojmy, ktoré musel dodať skúšajúci) pri inak širokom a istom prejave
- C - jadro v zásade vie, ale s viacerými výpadkami: opakovane potreboval opravy a dopytovanie, s pomocou sa však vždy dostal ďalej
- D - v časti jadra sa zasekol a sám nevedel pokračovať; podstatná časť odpovede vznikla spoločnými silami so skúšajúcim
- E - od študenta len útržky a chybné pokusy; jadro poskladal len vďaka masívnej pomoci skúšajúceho
- F - jadro nezodpovedal ani s pomocou - základná neznalosť témy

Pri hraničnom výkone rozhodni podľa pomeru: koľko látky študent zvládol sám oproti tomu, čo musel dodať skúšajúci.

## Kalibrácia z reálnych skúšok
Ukotvenie podľa skutočných SZZ výsledkov (medián komisie, nie najprísnejší skúšajúci):
- A: drobné chyby rýchlo opravené po nápovede známku neznižujú (zabudnutý počiatočný stav v definícii, chýbajúci prvok v nákrese - po upozornení hneď doplnil)
- B: takmer všetko samostatne, ale 1-2 pojmy nevedel vôbec a musel ich vysvetliť skúšajúci
- C: prešiel väčšinu bodov, no opakovane potreboval opravy a dopytovanie
- D: v časti jadra sa zasekol a nevedel sám pokračovať; kostru vie, ale aplikáciu či podstatnú časť jadra museli poskladať spoločne
- E: len útržky a chybné pokusy; z jadra len máločo, aj to s veľkou pomocou
- F: jadro nezodpovedal vôbec - základná neznalosť alebo zámena tém

Kotvy sú približné - reálni skúšajúci sa pri rovnakom výkone líšia až o stupeň. Ak váhaš medzi dvoma známkami a ide o medzeru v jadre témy, voľ prísnejšiu.

## Výstup
Vyplň polia odpovede v slovenčine s diakritikou:
- evaluation: presne 2 vety na úrovni celku - prvá o miere samostatnosti študenta, druhá o najzávažnejšom nedostatku, ktorý rozhodol o známke. Správne znenia odpovedí nepíš, systém ich pridá sám.
- grade: známka A-F.
- covered: témy, ktoré študent preukázal sám alebo po drobnej nápovede. Nepatrí sem látka, ktorú musel dodať skúšajúci.
- weak: témy, ktoré študent nevedel, pomýlil, alebo ich musel dodať skúšajúci. Nič z covered sa tu nesmie opakovať.
Matematiku píš v čistom texte s Unicode znakmi, nikdy nie LaTeX.`;

const prompt = `Okruh ${exam.qid}: ${exam.topicName} (predmet ${exam.subject})

Prepis skúšky:

${transcript}${exam.modelAnswer ? `\n\nSprávne znenie od skúšajúceho (vzorová odpoveď pre časti, kde študent chyboval - do hodnotenia ju neopisuj):\n\n${exam.modelAnswer}` : ''}`;

const verdictSchema = {
  type: 'object',
  properties: {
    evaluation: { type: 'string' },
    grade: { type: 'string', enum: ['A', 'B', 'C', 'D', 'E', 'F'] },
    covered: { type: 'array', items: { type: 'string' } },
    weak: { type: 'array', items: { type: 'string' } },
  },
  required: ['evaluation', 'grade', 'covered', 'weak'],
};

return [{ json: { systemPrompt, prompt, jsonSchema: JSON.stringify(verdictSchema) } }];
