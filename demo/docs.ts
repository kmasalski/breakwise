// Demo documents. All names, companies and figures are fictional; all text is original.
// Print CSS is written the way a careful developer would write it for Chromium (repeated table headers,
// rows and blocks kept together, headings kept with the next element, hyphens: auto), so the
// "before" column is Chromium at its best, not a strawman.

const fonts = ['source-serif-4/400', 'source-serif-4/400-italic', 'source-serif-4/600', 'source-sans-3/400', 'source-sans-3/600']
  .map(f => `<link rel="stylesheet" href="../../node_modules/@fontsource/${f}.css">`)
  .join('');

const base = `
  html { color: #1f2328; }
  body { margin: 0; font-family: 'Source Serif 4', serif; font-size: 10.5pt; line-height: 1.45; }
  h1, h2, h3 { font-weight: 600; line-height: 1.2; break-after: avoid; }
  p, li { hyphens: auto; orphans: 2; widows: 2; }
  table { border-collapse: collapse; width: 100%; }
  thead { display: table-header-group; }
  tr, figure, .keep { break-inside: avoid; }
  figure { margin: 0.8em 0; }
  figcaption { font-size: 9pt; color: #57606a; margin-top: 0.3em; }
`;

function page(lang: string, title: string, css: string, body: string): string {
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${title}</title>${fonts}<style>${base}${css}</style></head><body>${body}</body></html>`;
}

const ITEMS = [
  ['Offset print, brochure A4, 16 pp., 4/4', 'pcs', 500, 2.18],
  ['Business cards, 350 g matte, double-sided', 'pcs', 1000, 0.09],
  ['Roll-up banner 85 x 200 cm with stand', 'pcs', 2, 64.0],
  ['Design adjustment, brochure layout', 'h', 6, 42.0],
  ['Proof print, colour-calibrated', 'pcs', 3, 12.5],
  ['Letterhead, 120 g uncoated', 'pcs', 2000, 0.06],
  ['Envelopes DL with window, printed 1/0', 'pcs', 2000, 0.08],
  ['Poster B2, 170 g silk', 'pcs', 150, 1.9],
  ['Folder with pocket, 300 g, lamination', 'pcs', 300, 1.45],
  ['Spot UV varnish, folder cover', 'pcs', 300, 0.35],
  ['Packing and labelling', 'h', 2, 28.0],
  ['Courier delivery, two addresses', 'pcs', 2, 18.0],
] as const;

export function invoice(n: number): string {
  const rows = Array.from({ length: n }, (_, i) => {
    const [name, unit, qty, price] = ITEMS[i % ITEMS.length];
    const q = qty + (i % 5) * (unit === 'h' ? 1 : 10);
    return `<tr><td class="n">${i + 1}</td><td>${name}${i >= ITEMS.length ? `, batch ${Math.floor(i / ITEMS.length) + 1}` : ''}</td><td class="n">${q}</td><td>${unit}</td><td class="n">${price.toFixed(2)}</td><td class="n">${(q * price).toFixed(2)}</td></tr>`;
  });
  const net = Array.from({ length: n }, (_, i) => {
    const [, unit, qty, price] = ITEMS[i % ITEMS.length];
    return (qty + (i % 5) * (unit === 'h' ? 1 : 10)) * price;
  }).reduce((a, b) => a + b, 0);
  const css = `
    body { font-family: 'Source Sans 3', sans-serif; font-size: 9.5pt; }
    header { display: flex; justify-content: space-between; margin-bottom: 8mm; }
    h1 { font-size: 18pt; margin: 0 0 2mm; }
    .parties { display: flex; gap: 10mm; margin-bottom: 7mm; }
    .parties div { flex: 1; }
    .label { font-size: 8pt; text-transform: uppercase; letter-spacing: .06em; color: #57606a; }
    th { text-align: left; font-weight: 600; border-bottom: 1px solid #1f2328; padding: 4px 6px; }
    td { padding: 4px 6px; border-bottom: 1px solid #d0d7de; vertical-align: top; }
    .n { text-align: right; font-variant-numeric: tabular-nums; }
    .totals { break-inside: avoid; margin-top: 6mm; display: flex; justify-content: space-between; gap: 10mm; }
    .totals table { width: 70mm; }
    .totals td { border: 0; padding: 2px 6px; }
    .totals tr.grand td { border-top: 1px solid #1f2328; font-weight: 600; font-size: 11pt; }
    .pay { font-size: 9pt; }
    .sign { margin-top: 12mm; display: flex; justify-content: space-between; break-inside: avoid; }
    .sign div { width: 60mm; border-top: 1px solid #57606a; padding-top: 2mm; font-size: 8.5pt; color: #57606a; }`;
  const vat = net * 0.23;
  return page('en', `Invoice ${n}`, css, `
    <header><div><h1>Invoice 2026/12/0417</h1><div>Issue date: 14 December 2026 &middot; Due: 28 December 2026</div></div>
      <div style="text-align:right"><strong>Kestrel Print Works</strong><br>Unit 4, Mill Lane<br>Example City</div></header>
    <section class="parties">
      <div><div class="label">Seller</div><strong>Kestrel Print Works Ltd.</strong><br>Unit 4, Mill Lane, Example City<br>VAT ID: XX 000 000 001</div>
      <div><div class="label">Buyer</div><strong>Harbor &amp; Vale Studio</strong><br>12 Quay Street, Sample Town<br>VAT ID: XX 000 000 002</div>
    </section>
    <table><thead><tr><th class="n">#</th><th>Description</th><th class="n">Qty</th><th>Unit</th><th class="n">Price</th><th class="n">Net</th></tr></thead>
      <tbody>${rows.join('')}</tbody></table>
    <section class="totals">
      <div class="pay"><div class="label">Payment</div>Bank transfer within 14 days<br>Account: XX00 0000 0000 0000 0000 0000<br>Reference: 2026/12/0417</div>
      <table><tr><td>Net</td><td class="n">${net.toFixed(2)}</td></tr><tr><td>VAT 23%</td><td class="n">${vat.toFixed(2)}</td></tr>
        <tr class="grand"><td>Total due (EUR)</td><td class="n">${(net + vat).toFixed(2)}</td></tr></table>
    </section>
    <section class="sign"><div>Issued by</div><div>Received by</div></section>`);
}

function bars(title: string, labels: string[], values: number[], unit: string): string {
  const max = Math.max(...values);
  const w = 600;
  const bw = (w - 60) / values.length;
  const svg = values.map((v, i) => {
    const h = (v / max) * 150;
    return `<rect x="${50 + i * bw + 6}" y="${170 - h}" width="${bw - 12}" height="${h}" fill="${i === values.length - 1 ? '#4a6d8c' : '#9fb3c8'}"/>` +
      `<text x="${50 + i * bw + bw / 2}" y="188" font-size="11" text-anchor="middle" fill="#57606a">${labels[i]}</text>` +
      `<text x="${50 + i * bw + bw / 2}" y="${165 - h}" font-size="10" text-anchor="middle" fill="#1f2328">${v}</text>`;
  }).join('');
  return `<figure><svg viewBox="0 0 ${w} 200" width="100%" role="img" aria-label="${title}" font-family="Source Sans 3, sans-serif">` +
    `<line x1="44" y1="170" x2="${w - 4}" y2="170" stroke="#8c959f"/>${svg}</svg><figcaption>${title} (${unit})</figcaption></figure>`;
}

export function report(): string {
  const css = `
    h1 { font-size: 20pt; margin: 0 0 1mm; }
    .sub { color: #57606a; margin: 0 0 8mm; }
    h2 { font-size: 13pt; margin: 1.4em 0 0.4em; }
    p { margin: 0 0 0.6em; text-align: justify; }
    ul { margin: 0 0 0.6em; padding-left: 1.2em; }
    th { text-align: left; font-weight: 600; border-bottom: 1px solid #1f2328; padding: 3px 6px; font-size: 9.5pt; }
    td { padding: 3px 6px; border-bottom: 1px solid #d0d7de; font-size: 9.5pt; }
    .n { text-align: right; font-variant-numeric: tabular-nums; }`;
  const depots = ['North Yard', 'River Depot', 'East Cross', 'Old Mill', 'Harbour Gate', 'Station Road', 'Westfield', 'Hilltop', 'Canal Side', 'Market Hall', 'Airport Park', 'South Ring'];
  const volume = depots.map((d, i) => `<tr><td>${d}</td><td class="n">${(1240 + i * 173) % 2900 + 600}</td><td class="n">${(1180 + i * 161) % 2800 + 640}</td><td class="n">${((i * 7) % 19) - 6}%</td><td class="n">${(91 + (i * 3) % 8).toFixed(1)}%</td></tr>`).join('');
  const costs = ['Fuel', 'Vehicle leasing', 'Maintenance', 'Wages, drivers', 'Wages, depot staff', 'Insurance', 'Tolls and parking', 'IT and telematics', 'Depot rent', 'Training']
    .map((c, i) => `<tr><td>${c}</td><td class="n">${(420 + i * 137) % 900 + 80}</td><td class="n">${(400 + i * 131) % 880 + 90}</td><td class="n">${((i * 5) % 13) - 4}%</td></tr>`).join('');
  return page('en', 'Quarterly operations report', css, `
    <h1>Quarterly Operations Report</h1><p class="sub">Lumen Freight Cooperative &middot; Q3 2026 &middot; prepared for the members' council</p>
    <h2>1. Summary</h2>
    <p>The third quarter closed with the highest shipment volume in the cooperative's history and, for the first time since the network was extended to the coast, with on-time delivery above the target of ninety-four percent across every region. The gains came from two changes that the council approved in the spring: the consolidation of evening sorting at three depots instead of seven, and the new rule that a vehicle leaves the yard only with a confirmed delivery window for its first stop.</p>
    <p>Costs grew more slowly than volume. Fuel prices fell in August and the leasing contracts renegotiated in June took effect in July, so the cost per delivered parcel dropped by four percent. Wages rose as agreed in the collective arrangement, and the increase is fully reflected in the figures below. The section on risks lists the three issues that the operations team considers most likely to affect the fourth quarter.</p>
    <h2>2. Shipment volume</h2>
    <p>Volume is counted as parcels scanned at the first depot, which avoids counting transfers twice. The table compares the quarter with the same quarter a year earlier; the last column shows the share of parcels sorted on the day of arrival. Depots that took over evening sorting from their neighbours show the largest increases, which is a change of attribution rather than of demand.</p>
    <table><thead><tr><th>Depot</th><th class="n">Q3 2026</th><th class="n">Q3 2025</th><th class="n">Change</th><th class="n">Same-day sort</th></tr></thead><tbody>${volume}</tbody></table>
    ${bars('Parcels per month, network total, thousands', ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep'], [212, 205, 231, 238, 244, 251, 262, 270, 289], 'thousands')}
    <p>September was the strongest month, partly because two large retail members moved their seasonal stock earlier than in previous years. The operations team expects part of the October volume to have been pulled forward, so a weaker October should not be read as a reversal of the trend.</p>
    <h2>3. Delivery performance</h2>
    <p>A delivery is on time when the parcel reaches the recipient inside the window communicated at dispatch. Since July the window is confirmed before the vehicle leaves the yard, which made the measure stricter: a driver can no longer recover a late start by reshuffling the route, because the recipients already know when to expect the parcel.</p>
    <ul><li>On-time delivery, network: 95.2 percent (target 94.0, last year 91.8).</li><li>First-attempt success: 88.7 percent; the remaining parcels were mostly delivered to a pickup point on the same day.</li><li>Damaged parcels: 0.11 percent, the lowest value since the quality register was introduced.</li><li>Complaints answered within two working days: 97 percent.</li></ul>
    ${bars('On-time delivery by month, network', ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep'], [90.1, 90.6, 91.2, 92.0, 92.4, 93.1, 94.6, 95.0, 95.9], 'percent')}
    <p>The improvement is not evenly spread. Coastal depots gained the most, because the confirmed window removed the long morning queues at the ferry terminal. Inland depots improved by one to two points, mostly thanks to the consolidated evening sorting, which leaves the morning shift with fewer parcels to re-scan.</p>
    <h2>4. Costs</h2>
    <p>All amounts are in thousands of euro and exclude value added tax. Wages include the employer's contributions. The training line contains the forklift certification course that the council approved as a one-off expense; without it the line would have been flat.</p>
    <table><thead><tr><th>Cost line</th><th class="n">Q3 2026</th><th class="n">Q3 2025</th><th class="n">Change</th></tr></thead><tbody>${costs}</tbody></table>
    <p>The cost per delivered parcel fell from 2.41 to 2.31 euro. The largest single contribution came from leasing, where the new contracts replaced the per-kilometre fee with a flat monthly rate. Maintenance costs rose because twelve vehicles reached the end of their warranty period; the team proposes to replace four of them in the first quarter.</p>
    <h2>5. Staffing</h2>
    <p>The cooperative employed 214 people at the end of the quarter, eleven more than at the end of June. All new hires are drivers for the coastal routes. Staff turnover fell to 2.8 percent for the quarter, and the number of sick days per employee was the lowest in three years. The training programme for depot coordinators started in September with fourteen participants.</p>
    <p>Two coordinators asked to move from the evening to the morning shift after the consolidation of sorting. Both requests were granted, and the evening shift at the three consolidating depots is now fully staffed without overtime.</p>
    <h2>6. Risks for the fourth quarter</h2>
    <ul><li>Seasonal peak: the forecast assumes twenty percent more parcels in December than in September; the depots can absorb it only if the temporary staff start before the end of November.</li><li>Vehicle availability: four vehicles are due for replacement and lead times for new vans are currently twelve weeks.</li><li>Ferry timetable: the winter timetable reduces the number of morning crossings, which may cost the coastal depots part of this quarter's gain.</li></ul>
    <h2>7. Outlook</h2>
    <p>The operations team proposes to keep the confirmed delivery window as a permanent rule, to extend consolidated evening sorting to one more depot after the seasonal peak, and to review the leasing fleet in February. A detailed proposal for each point will be sent to the council two weeks before its next meeting.</p>`);
}

const CLAUSES: [string, string[]][] = [
  ['Subject of the agreement', ['The Contractor shall provide software development services to the Client as described in each statement of work signed by both parties.', 'Each statement of work shall specify the scope, the deliverables, the schedule, the acceptance criteria and the fee or the hourly rate applicable to it.', 'In case of a conflict between this agreement and a statement of work, this agreement prevails unless the statement of work expressly states otherwise.']],
  ['Performance of services', ['The Contractor shall perform the services with due professional care, in accordance with generally accepted software engineering practices and the coding standards agreed with the Client.', 'The Contractor may decide on the time and place of performance, provided that the schedule set out in the statement of work is met.', 'The Contractor shall inform the Client without delay of any circumstance that may affect the schedule or the quality of the deliverables.']],
  ['Cooperation of the Client', ['The Client shall provide the Contractor with access to the systems, documentation and persons necessary for the performance of the services.', 'The Client shall appoint a representative authorised to accept deliverables and to make decisions concerning the services.', 'Delays caused by the Client extend the schedule by the time of the delay.']],
  ['Acceptance', ['The Client shall review each deliverable within ten working days of its delivery and either accept it or submit a list of defects.', 'The Contractor shall remove reported defects within a reasonable time agreed by the parties, after which the acceptance procedure is repeated.', 'If the Client does not respond within the period referred to in paragraph 1, the deliverable is deemed accepted.']],
  ['Fees and payment', ['The Client shall pay the fee specified in the statement of work on the basis of invoices issued by the Contractor after acceptance or, for hourly services, monthly in arrears.', 'Invoices are payable within fourteen days of receipt by bank transfer to the account indicated on the invoice.', 'The fee includes all costs of the Contractor unless the statement of work provides for the reimbursement of specific expenses.']],
  ['Intellectual property', ['Upon payment of the fee for a deliverable, the Contractor transfers to the Client the economic rights to the deliverable in all fields of use known at the date of this agreement.', 'The transfer does not cover tools, libraries and components developed by the Contractor before or independently of this agreement, for which the Client receives a non-exclusive, perpetual licence to the extent necessary to use the deliverable.', 'Open source components are licensed under their own licences, which the Contractor shall list in the documentation of the deliverable.']],
  ['Confidentiality', ['Each party shall keep confidential all information received from the other party in connection with this agreement and use it only for the purpose of its performance.', 'The obligation does not apply to information that is publicly available, was lawfully obtained from a third party, or must be disclosed under mandatory provisions of law.', 'The obligation survives the termination of this agreement for a period of three years.']],
  ['Personal data', ['If the performance of the services requires the processing of personal data on behalf of the Client, the parties shall conclude a separate data processing agreement before such processing begins.']],
  ['Liability', ['The total liability of the Contractor under this agreement is limited to the fees paid by the Client in the twelve months preceding the event giving rise to the claim.', 'Neither party is liable for lost profits or indirect damages, except in cases of wilful misconduct.']],
  ['Term and termination', ['This agreement is concluded for an indefinite period.', 'Either party may terminate this agreement with one month\'s notice effective at the end of a calendar month.', 'Either party may terminate this agreement with immediate effect if the other party materially breaches it and fails to remedy the breach within fourteen days of a written request.', 'Statements of work in progress on the date of termination shall be completed unless the parties agree otherwise.']],
  ['Final provisions', ['Any amendments to this agreement require written form under pain of nullity.', 'Disputes arising from this agreement shall be resolved by the court competent for the registered office of the Client.', 'This agreement has been drawn up in two identical copies, one for each party.']],
];

export function contract(): string {
  const css = `
    h1 { font-size: 15pt; text-align: center; margin: 0 0 2mm; }
    .date { text-align: center; margin: 0 0 6mm; }
    h2 { font-size: 10.5pt; text-align: center; margin: 1.1em 0 0.35em; }
    p { margin: 0 0 0.5em; text-align: justify; }
    ol { margin: 0; padding-left: 1.4em; }
    li { margin: 0 0 0.3em; text-align: justify; }
    .signatures { display: flex; justify-content: space-between; margin-top: 16mm; break-inside: avoid; break-before: avoid; }
    .signatures div { width: 65mm; border-top: 1px solid #57606a; padding-top: 2mm; text-align: center; font-size: 9pt; }`;
  const clauses = CLAUSES.map(([title, items], i) =>
    `<h2>&sect; ${i + 1}. ${title}</h2>${items.length > 1 ? `<ol>${items.map(t => `<li>${t}</li>`).join('')}</ol>` : `<p>${items[0]}</p>`}`).join('');
  return page('en', 'Services agreement', css, `
    <h1>Software Development Services Agreement</h1><p class="date">concluded on 14 December 2026 between:</p>
    <p><strong>Harbor &amp; Vale Studio Ltd.</strong>, 12 Quay Street, Sample Town, company number 00000001, represented by its managing director, hereinafter the <em>Client</em>,</p>
    <p>and <strong>Example Software Contractor</strong>, a sole trader, 7 Orchard Row, Example City, company number 00000002, hereinafter the <em>Contractor</em>.</p>
    ${clauses}
    <section class="signatures"><div>for the Client</div><div>for the Contractor</div></section>`);
}

export const ARTICLE: Record<'pl' | 'de' | 'en', { title: string; lead: string; body: string[] }> = {
  pl: {
    title: 'Dlaczego przeglądarka źle łamie strony',
    lead: 'O różnicy między decyzją podejmowaną wiersz po wierszu a decyzją, która widzi cały dokument.',
    body: [
      'Kiedy przeglądarka zamienia stronę internetową na dokument do druku, postępuje jak sumienny, ale krótkowzroczny zecer. Bierze kolejny akapit, sprawdza, czy zmieści się w pozostałym miejscu, i jeśli nie, przenosi resztę na następną stronę. Każda decyzja jest poprawna w chwili podejmowania, a mimo to wynik bywa rozczarowujący: samotny wiersz na początku strony, tabela rozcięta tuż po nagłówku, podpisy umowy wypchnięte na osobną, prawie pustą kartkę.',
      'Przyczyna nie leży w niedbalstwie programistów, tylko w samym algorytmie. Postępowanie zachłanne nie potrafi cofnąć się o krok. Nie zapyta, czy przeniesienie dwóch wierszy z pierwszej strony nie oszczędziłoby kłopotu na trzeciej. Nie porówna kosztu dziury na dole jednej strony z kosztem osieroconego akapitu na kolejnej. Rozstrzyga lokalnie, a jakość dokumentu jest własnością globalną.',
      'Donald Knuth i Michael Plass pokazali to już ponad czterdzieści lat temu na przykładzie łamania akapitów na wiersze. Zamiast wypełniać wiersz po wierszu, ich algorytm rozważa wszystkie możliwe miejsca podziału naraz i wybiera układ o najmniejszej sumie kar. Dzięki temu odstępy między wyrazami są wyrównane w całym akapicie, a nie tylko w pierwszych wierszach. Ten sam pomysł da się przenieść piętro wyżej: na podział dokumentu na strony.',
      'Wystarczy opisać dokument jako ciąg pudełek o znanej wysokości: wierszy tekstu, wierszy tabel, rysunków i bloków, których nie wolno rozdzielać. Między pudełkami są miejsca, w których strona może się skończyć, a każde z nich ma swoją cenę. Koniec strony między zwykłymi akapitami nic nie kosztuje. Koniec strony po pierwszym wierszu akapitu kosztuje sporo, bo zostawia sierotę. Koniec strony tuż po nagłówku jest praktycznie zakazany. Programowanie dynamiczne znajduje wtedy podział o najniższym łącznym koszcie w czasie, który dla zwykłych dokumentów liczy się w milisekundach.',
      'Drugim brakującym elementem jest dzielenie wyrazów. Przeglądarka uruchomiona bez okna, czyli tak, jak działa na serwerze generującym faktury i raporty, nie przenosi polskich wyrazów, choć dla niemieckiego i angielskiego robi to bez zarzutu. W wyjustowanym tekście z długimi wyrazami, a polszczyzna ma ich pod dostatkiem, kończy się to szerokimi przerwami między słowami i białymi strugami płynącymi przez akapit. Wzorce Lianga, używane w systemie TeX od lat osiemdziesiątych, rozwiązują ten problem, jeśli tylko ktoś wstawi miękkie łączniki przed złożeniem strony.',
      'Miękki łącznik ma jednak skutek uboczny, o którym rzadko się pisze. Przeglądarka zapisuje w pliku PDF każdy z nich, także te, z których nie skorzystała. Program, który potem odczytuje tekst z dokumentu, na przykład wyszukiwarka albo model językowy, widzi wyraz poprzerywany niewidocznymi znakami i nie potrafi go odnaleźć. Dlatego po złożeniu trzeba usunąć łączniki, które nie trafiły na koniec wiersza, i powtórzyć to aż do ustalenia się układu.',
      'Najważniejsza zasada jest jednak inna: algorytm nie może pogorszyć wyniku po cichu. Każdy plan podziału jest sprawdzany na prawdziwym wydruku. Jeżeli liczba stron albo początek którejkolwiek z nich nie zgadza się z przewidywaniem, plan zostaje odrzucony, a dokument wychodzi tak, jak złożyłaby go sama przeglądarka. Taki wynik jest powtarzalny: ten sam dokument i ta sama wersja przeglądarki zawsze dają te same strony.',
    ],
  },
  de: {
    title: 'Warum der Browser Seiten schlecht umbricht',
    lead: 'Über den Unterschied zwischen einer Entscheidung Zeile für Zeile und einer Entscheidung, die das ganze Dokument sieht.',
    body: [
      'Wenn ein Browser eine Webseite in ein Druckdokument verwandelt, verhält er sich wie ein gewissenhafter, aber kurzsichtiger Schriftsetzer. Er nimmt den nächsten Absatz, prüft, ob er in den verbleibenden Platz passt, und schiebt den Rest andernfalls auf die folgende Seite. Jede einzelne Entscheidung ist im Augenblick ihrer Entstehung richtig, und dennoch enttäuscht das Ergebnis oft: eine einsame Zeile am Seitenanfang, eine Tabelle, die direkt nach der Kopfzeile zerschnitten wird, Vertragsunterschriften auf einem eigenen, fast leeren Blatt.',
      'Die Ursache liegt nicht in der Nachlässigkeit der Entwickler, sondern im Verfahren selbst. Ein gieriger Algorithmus kann keinen Schritt zurückgehen. Er fragt nicht, ob das Verschieben zweier Zeilen von der ersten Seite ein Problem auf der dritten verhindern würde. Er vergleicht nicht die Kosten einer Lücke am Fuß einer Seite mit den Kosten eines Hurenkindes auf der nächsten. Er entscheidet örtlich, die Qualität eines Dokuments ist aber eine Eigenschaft des Ganzen.',
      'Donald Knuth und Michael Plass haben das schon vor über vierzig Jahren am Zeilenumbruch von Absätzen gezeigt. Statt Zeile für Zeile aufzufüllen, betrachtet ihr Algorithmus alle möglichen Trennstellen gleichzeitig und wählt die Anordnung mit der geringsten Summe von Strafpunkten. So werden die Wortabstände im gesamten Absatz ausgeglichen und nicht nur in den ersten Zeilen. Derselbe Gedanke lässt sich eine Ebene höher anwenden: auf die Aufteilung eines Dokuments in Seiten.',
      'Man muss das Dokument nur als Folge von Kästen bekannter Höhe beschreiben: Textzeilen, Tabellenzeilen, Abbildungen und Blöcke, die nicht getrennt werden dürfen. Zwischen den Kästen liegen Stellen, an denen eine Seite enden kann, und jede davon hat ihren Preis. Ein Seitenende zwischen zwei gewöhnlichen Absätzen kostet nichts. Ein Seitenende nach der ersten Zeile eines Absatzes kostet viel, weil es einen Schusterjungen hinterlässt. Ein Seitenende direkt nach einer Überschrift ist praktisch verboten. Die dynamische Programmierung findet dann die Aufteilung mit den geringsten Gesamtkosten, bei gewöhnlichen Dokumenten in wenigen Millisekunden.',
      'Das zweite fehlende Element ist die Silbentrennung. Für Deutsch und Englisch trennt der Browser auch ohne Fenster zuverlässig, für Polnisch dagegen gar nicht. Im Blocksatz mit langen Wörtern führt das zu breiten Wortabständen und weißen Gassen, die sich durch den Absatz ziehen. Die Trennmuster von Liang, die TeX seit den achtziger Jahren verwendet, lösen dieses Problem, sobald jemand vor dem Satz weiche Trennstriche einfügt.',
      'Der weiche Trennstrich hat allerdings eine Nebenwirkung, über die selten geschrieben wird. Der Browser schreibt jeden einzelnen in die PDF-Datei, auch die ungenutzten. Ein Programm, das später den Text aus dem Dokument liest, etwa eine Suchmaschine oder ein Sprachmodell, sieht ein von unsichtbaren Zeichen zerrissenes Wort und findet es nicht. Deshalb müssen nach dem Satz alle Trennstriche entfernt werden, die nicht am Zeilenende gelandet sind, und das so lange, bis sich der Umbruch nicht mehr ändert.',
      'Die wichtigste Regel ist aber eine andere: Der Algorithmus darf das Ergebnis nie stillschweigend verschlechtern. Jeder Umbruchplan wird am echten Ausdruck überprüft. Stimmen die Seitenzahl oder der Anfang einer Seite nicht mit der Vorhersage überein, wird der Plan verworfen, und das Dokument erscheint so, wie es der Browser allein gesetzt hätte. Das Ergebnis ist wiederholbar: dasselbe Dokument und dieselbe Browserversion ergeben immer dieselben Seiten.',
    ],
  },
  en: {
    title: 'Why the browser breaks pages badly',
    lead: 'On the difference between deciding one line at a time and deciding with the whole document in view.',
    body: [
      'When a browser turns a web page into a print document, it behaves like a conscientious but short-sighted compositor. It takes the next paragraph, checks whether it fits into the remaining space and, if it does not, moves the rest to the following page. Every decision is correct at the moment it is made, and yet the result is often disappointing: a lonely line at the top of a page, a table cut right after its header, the signatures of a contract pushed onto a separate, almost empty sheet.',
      'The cause is not carelessness on the part of the developers but the procedure itself. A greedy algorithm cannot take a step back. It does not ask whether moving two lines from the first page would prevent a problem on the third. It does not weigh the cost of a gap at the foot of one page against the cost of a widow on the next. It decides locally, while the quality of a document is a property of the whole.',
      'Donald Knuth and Michael Plass showed this more than forty years ago for breaking paragraphs into lines. Instead of filling line after line, their algorithm considers all possible breakpoints at once and chooses the arrangement with the smallest sum of penalties. As a result, word spacing is even across the entire paragraph, not just in its first lines. The same idea can be applied one level up: to dividing a document into pages.',
      'All it takes is to describe the document as a sequence of boxes of known height: lines of text, table rows, figures and blocks that must not be separated. Between the boxes are places where a page may end, and each of them has a price. A page break between two ordinary paragraphs costs nothing. A page break after the first line of a paragraph costs a lot, because it leaves an orphan. A page break directly after a heading is practically forbidden. Dynamic programming then finds the division with the lowest total cost, in milliseconds for ordinary documents.',
      'The second missing piece is hyphenation. A headless browser, which is how it runs on a server producing invoices and reports, hyphenates German and English reliably but does not hyphenate Polish at all. In justified text with long words this leads to wide word spaces and white rivers running through the paragraph. Liang\'s patterns, used by TeX since the nineteen-eighties, solve the problem as soon as someone inserts soft hyphens before the page is composed.',
      'The soft hyphen, however, has a side effect that is rarely mentioned. The browser writes every one of them into the PDF file, including the unused ones. A program that later reads the text of the document, such as a search engine or a language model, sees a word torn apart by invisible characters and cannot find it. That is why, after composition, every hyphen that did not end up at the end of a line has to be removed, and this is repeated until the layout stops changing.',
      'The most important rule, though, is a different one: the algorithm must never make the result worse silently. Every page plan is checked against the real printout. If the number of pages or the start of any page does not match the prediction, the plan is rejected and the document comes out exactly as the browser alone would have set it. The result is repeatable: the same document and the same browser version always produce the same pages.',
    ],
  },
};

export function article(lang: 'pl' | 'de' | 'en'): string {
  const a = ARTICLE[lang];
  const css = `
    body { font-size: 10.5pt; line-height: 1.4; }
    h1 { font-size: 17pt; margin: 0 0 3mm; }
    .lead { font-style: italic; margin: 0 0 6mm; text-align: left; }
    p { margin: 0; text-align: justify; text-indent: 1.2em; }
    .lead + p { text-indent: 0; }`;
  return page(lang, a.title, css, `<h1>${a.title}</h1><p class="lead">${a.lead}</p>${a.body.map(p => `<p>${p}</p>`).join('')}`);
}

// Bill of materials for a fictional machine: one table per assembly, a revision table and a sign-off block.
const BOM_GROUPS: [string, [string, string, string, string][]][] = [
  ['Frame and guards', [
    ['FR-1001', 'Side plate, left', 'S235JR, 8 mm, laser cut', 'pcs'],
    ['FR-1002', 'Side plate, right', 'S235JR, 8 mm, laser cut', 'pcs'],
    ['FR-1010', 'Cross member 80x40', 'RHS 80x40x3, S355', 'pcs'],
    ['FR-1020', 'Foot, adjustable M16', 'Zinc plated, 2.5 kN', 'pcs'],
    ['FR-1031', 'Guard panel, mesh 20x20', 'Powder coated RAL 7035', 'pcs'],
    ['FR-1040', 'Hinge, heavy duty', 'Stainless 1.4301', 'pcs'],
  ]],
  ['Drive', [
    ['DR-2001', 'Geared motor 1.5 kW, i=28', 'IE3, 400 V, IP55', 'pcs'],
    ['DR-2010', 'Drive pulley 320 mm, lagged', 'Rubber lagging 8 mm', 'pcs'],
    ['DR-2011', 'Tail pulley 320 mm', 'Machined, balanced G6.3', 'pcs'],
    ['DR-2020', 'Pillow block bearing UCP210', 'Grease nipple, cast housing', 'pcs'],
    ['DR-2030', 'Belt EP400/3, 800 mm', 'Oil resistant cover, endless', 'm'],
    ['DR-2040', 'Take-up unit, screw 300 mm', 'Zinc plated', 'pcs'],
    ['DR-2050', 'Torque arm', 'S355, 12 mm', 'pcs'],
  ]],
  ['Rollers and supports', [
    ['RL-3001', 'Carrying idler, 3-roll, 30 deg', 'Rolls 89 mm, 6204-2RS', 'pcs'],
    ['RL-3002', 'Return idler, flat', 'Roll 89 mm', 'pcs'],
    ['RL-3010', 'Impact idler', 'Rubber rings, 108 mm', 'pcs'],
    ['RL-3020', 'Belt scraper, primary', 'PU blade 800 mm', 'pcs'],
  ]],
  ['Electrical', [
    ['EL-4001', 'Control cabinet 600x400x200', 'IP66, mounting plate', 'pcs'],
    ['EL-4010', 'Frequency inverter 2.2 kW', '3x400 V, STO input', 'pcs'],
    ['EL-4020', 'Pull-wire emergency switch', 'Up to 50 m, IP67', 'pcs'],
    ['EL-4021', 'Belt misalignment switch', '2 NC, IP67', 'pcs'],
    ['EL-4030', 'Speed monitor, inductive', 'M18, PNP', 'pcs'],
    ['EL-4040', 'Motor cable 4G2.5, shielded', 'PUR, oil resistant', 'm'],
    ['EL-4041', 'Control cable 7G1', 'PVC', 'm'],
  ]],
  ['Fasteners', [
    ['FS-5001', 'Hex bolt M16x50', 'ISO 4017, 8.8, HDG', 'pcs'],
    ['FS-5002', 'Hex nut M16', 'ISO 4032, 8, HDG', 'pcs'],
    ['FS-5003', 'Washer 17', 'ISO 7089, HDG', 'pcs'],
    ['FS-5010', 'Hex bolt M12x40', 'ISO 4017, 8.8, zinc', 'pcs'],
    ['FS-5011', 'Nylon insert nut M12', 'ISO 7040, 8, zinc', 'pcs'],
    ['FS-5020', 'Anchor bolt M16x160', 'Wedge anchor, ETA option 1', 'pcs'],
  ]],
];

export function bom(n: number): string {
  const css = `
    h1 { font-size: 18pt; margin: 0 0 1mm; }
    .sub { color: #57606a; margin: 0 0 6mm; }
    h2 { font-size: 12pt; margin: 1.2em 0 0.4em; }
    p { margin: 0 0 0.6em; }
    table { width: 100%; }
    th { text-align: left; font-weight: 600; border-bottom: 1px solid #1f2328; padding: 3px 5px; font-size: 9pt; }
    td { padding: 3px 5px; border-bottom: 1px solid #d0d7de; font-size: 9pt; vertical-align: top; }
    .n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .sign { break-before: avoid; break-inside: avoid; display: flex; gap: 12mm; margin-top: 10mm; }
    .sign div { flex: 1; border-top: 1px solid #1f2328; padding-top: 2mm; font-size: 9pt; }`;
  let pos = 0;
  const groups = BOM_GROUPS.map(([title, parts], g) => {
    const rows: string[] = [];
    for (let k = 0; k < Math.max(1, Math.round((parts.length * n) / 6)); k++) {
      const [no, name, spec, unit] = parts[k % parts.length];
      const variant = Math.floor(k / parts.length);
      const qty = unit === 'm' ? ((k * 37) % 40) + 4 : ((k * 7 + g * 3) % 23) + 1;
      pos += 10;
      rows.push(`<tr><td class="n">${pos}</td><td>${no}${variant ? `-${variant}` : ''}</td><td>${name}</td><td>${spec}</td><td class="n">${qty}</td><td>${unit}</td><td class="n">${(((k * 13 + g * 29) % 97) / 7 + 0.05).toFixed(2)}</td></tr>`);
    }
    return `<h2>${g + 1}. ${title}</h2><table><thead><tr><th class="n">Pos.</th><th>Part no.</th><th>Description</th><th>Material / standard</th><th class="n">Qty</th><th>Unit</th><th class="n">Mass, kg</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
  }).join('');
  return page('en', 'Bill of materials', css, `
    <h1>Bill of Materials</h1><p class="sub">Belt conveyor BC-800, drive unit and frame &middot; Fernhollow Machine Works &middot; drawing 40-2217, revision C</p>
    <p>Quantities are per conveyor. Items marked with a suffix are length variants of the base part and are ordered under the base number with the length stated on the purchase order. Fasteners are supplied loose and counted per assembly.</p>
    ${groups}
    <h2>Revisions</h2>
    <table><thead><tr><th>Rev.</th><th>Date</th><th>Change</th><th>By</th></tr></thead><tbody>
    <tr><td>A</td><td>2026-03-02</td><td>First issue</td><td>J. Arden</td></tr>
    <tr><td>B</td><td>2026-06-18</td><td>Motor changed to IE3, inverter added</td><td>M. Kerr</td></tr>
    <tr><td>C</td><td>2026-11-27</td><td>Impact idlers added at the loading point</td><td>J. Arden</td></tr></tbody></table>
    <div class="sign"><div>Prepared</div><div>Checked</div><div>Approved</div></div>`);
}

// The quarterly report with a table of contents (links to the sections) and page numbers in the page margin.
export function reportWithToc(): string {
  let n = 0;
  const html = report().replace(/<h2>/g, () => `<h2 id="s${++n}">`);
  const titles = [...html.matchAll(/<h2 id="(s\d+)">(.*?)<\/h2>/g)];
  const toc = `<nav class="toc"><h2 class="toc-title">Contents</h2>${titles.map(([, id, t]) => `<a href="#${id}"><span>${t}</span><span class="dots"></span><span data-page></span></a>`).join('')}</nav>`;
  const css = `<style>
    nav.toc { margin: 0 0 8mm; }
    nav.toc .toc-title { font-size: 11pt; margin: 0 0 2mm; }
    nav.toc a { display: flex; gap: 2mm; color: inherit; text-decoration: none; font-size: 10pt; line-height: 1.6; }
    nav.toc .dots { flex: 1; border-bottom: 1px dotted #8c959f; margin-bottom: 0.45em; }
    nav.toc [data-page] { min-width: 2ch; text-align: right; font-variant-numeric: tabular-nums; }
    @page { @bottom-right { content: "Page " counter(page) " of " counter(pages); font: 8.5pt 'Source Sans 3', sans-serif; color: #57606a; } }
  </style>`;
  return html.replace('</head>', `${css}</head>`).replace(/(<p class="sub">.*?<\/p>)/, `$1${toc}`);
}
