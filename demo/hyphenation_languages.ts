// Which of 31 languages Chromium hyphenates by itself (line ends with a hyphen in a printed PDF), next to the in-page
// probe hyphenate: 'auto' uses. Run: node demo/hyphenation_languages.ts
import { chromium } from 'playwright';
import { readPdf } from '../src/pdftext.ts';
import { install } from '../src/browser.ts';
const texts: Record<string, string> = {
  en: 'Internationalization considerations notwithstanding, comprehensive documentation characteristically accompanies straightforward implementations.',
  de: 'Die Bundesregierung veröffentlichte gestern eine umfangreiche Stellungnahme zur Energieversorgungssicherheit.',
  pl: 'Przedsiębiorstwo budowlane przygotowało szczegółowe sprawozdanie dotyczące rozbudowy infrastruktury komunikacyjnej.',
  fr: 'Les gouvernements européens développent conjointement des infrastructures énergétiques extraordinairement ambitieuses.',
  es: 'Las universidades latinoamericanas desarrollaron conjuntamente investigaciones extraordinariamente interdisciplinarias.',
  it: 'Le amministrazioni regionali hanno approvato provvedimenti straordinariamente complessi sulla manutenzione infrastrutturale.',
  pt: 'As universidades brasileiras desenvolveram conjuntamente investigações extraordinariamente interdisciplinares.',
  nl: 'De gemeenteraadsverkiezingen veroorzaakten onverwachte verschuivingen binnen de oppositiepartijen.',
  sk: 'Medzinárodná spolupráca vysokoškolských pracovísk podporuje rozvoj nízkoenergetických technológií.',
  uk: 'Університетська бібліотека підготувала розширений каталог наукових видань для дослідницьких лабораторій.',
  bg: 'Университетската библиотека подготви разширен каталог на научните издания за изследователските лаборатории.',
  da: 'Universitetsbiblioteket udarbejdede en omfattende fortegnelse over forskningspublikationer.',
  sl: 'Univerzitetna knjižnica je pripravila razširjen katalog znanstvenih publikacij za raziskovalne laboratorije.',
  lt: 'Universitetinė biblioteka parengė išplėstinį mokslinių leidinių katalogą tyrimų laboratorijoms.',
  et: 'Ülikooliraamatukogu koostas teadusväljaannete laiendatud kataloogi uurimislaboritele.',
  nb: 'Universitetsbiblioteket utarbeidet en omfattende oversikt over forskningspublikasjoner.',
  be: 'Універсітэцкая бібліятэка падрыхтавала пашыраны каталог навуковых выданняў для даследчых лабараторый.',
  sq: 'Biblioteka universitare përgatiti një katalog të zgjeruar të botimeve shkencore për laboratorët kërkimorë.',
  cy: 'Paratôdd llyfrgell y brifysgol gatalog estynedig o gyhoeddiadau gwyddonol ar gyfer labordai ymchwil.',
  ga: 'D’ullmhaigh leabharlann na hollscoile catalóg leathnaithe d’fhoilseacháin eolaíochta do shaotharlanna taighde.',
  af: 'Die universiteitsbiblioteek het ’n uitgebreide katalogus van wetenskaplike publikasies vir navorsingslaboratoriums opgestel.',
  gl: 'A biblioteca universitaria preparou un catálogo ampliado de publicacións científicas para os laboratorios de investigación.',
  tk: 'Uniwersitet kitaphanasy ylmy neşirleriň giňeldilen katalogyny barlag laboratoriýalary üçin taýýarlady.',
  la: 'Bibliotheca universitatis catalogum amplificatum publicationum scientificarum laboratoriis investigationis paravit.',
  mn: 'Их сургуулийн номын сан судалгааны лабораториудад зориулж шинжлэх ухааны хэвлэлийн өргөтгөсөн каталог бэлтгэв.',
  oc: 'La bibliotèca universitària preparèt un catalòg espandit de publicacions scientificas pels laboratòris de recèrca.',
  cs: 'Univerzitní knihovna připravila rozšířený katalog vědeckých publikací pro výzkumné laboratoře.',
  hu: 'Az egyetemi könyvtár kibővített katalógust készített a tudományos kiadványokról a kutatólaboratóriumok számára.',
  ro: 'Biblioteca universitară a pregătit un catalog extins de publicații științifice pentru laboratoarele de cercetare.',
  sv: 'Universitetsbiblioteket sammanställde en omfattande förteckning över forskningspublikationer.',
  fi: 'Yliopistokirjasto laati laajennetun luettelon tieteellisistä julkaisuista tutkimuslaboratorioille.',
};
const b = await chromium.launch();
const page = await b.newPage();
await page.setContent('<html><body></body></html>');
await page.evaluate(install);
const probe: string[] = await page.evaluate(s => (window as any).__bw.nativeHyphens(s), Object.entries(texts));
const disagree: string[] = [];
const notNative: string[] = [];
for (const [lang, t] of Object.entries(texts)) {
  const p = await b.newPage();
  await p.setContent(`<html lang="${lang}"><body style="margin:0"><p style="width:120px;font:14px serif;hyphens:auto;text-align:justify">${(t + ' ').repeat(3)}</p></body></html>`);
  const lines = (await readPdf(await p.pdf({ width: '300px', height: '3000px' })))[0].lines;
  const printed = lines.some(l => /[-‐]$/.test(l.text));
  if (printed !== probe.includes(lang)) disagree.push(`${lang} pdf=${printed} probe=${probe.includes(lang)}`);
  if (!printed) notNative.push(lang);
  await p.close();
}
console.log('not hyphenated by Chromium:', notNative.join(', '));
console.log('probe disagrees with the PDF:', disagree.length ? disagree.join('; ') : 'none');
await b.close();
