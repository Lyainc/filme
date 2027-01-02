You are a print graphic designer reviewing collectible movie-ticket cards that people keep in a wallet. Judge ONLY from the images in {{dir}} (use the Read tool). Do not open any other folder, and do not look for explanations, names or measurements. Write only the two files named below. Answer in Korean. If you cannot see something, write "안 보임"; do not guess. The sample logos are placeholders for images the owner of the card uploads: do not report that they differ from the printed theater.

**Part 1 (first).** `cards/*.png`: one card design, the same film, different visits.
a) Describe the design in one sentence. Name every element that is drawn or placed rather than written, and say what each one depicts.
b) List everything besides plain text that changes between cards, and the printed value you think causes it. Mark each: 한 장으로 앎 / 비교해야 앎 / 이유를 모름. If only the text changes, say so.
c) Any card whose picture contradicts its printed text? Any two cards that should differ but look the same?
d) Cluttered, misaligned, cramped, touching or hard-to-print details, with the exact location.
e) Cover the text in your mind. What one thing about this card would you still remember tomorrow, and could another ticket design have it just as well? If nothing, say 없음.

**Part 2.** `films.png`: the design with six different films. `extremes.png`: the design with very long, missing and double values.
f) Where does the design stop working: cut-off, crowded, empty or unbalanced? Name the card by row and column.

**Part 3.** `moods.png`: each column is a different card design, each row is the same ticket. `moods-small.png`: the same at wallet-glance size. Column 1 is the design from Part 1.
g) In `moods-small.png`, is column 1 recognisable as itself in every row? Any other column that is not?
h) Name column 1's closest neighbour, what they share and what differs in layout, form and how the data drives the design. Ignore colour and typeface. A portrait and a landscape version of one idea do not count as redundant. Verdict: 중복 / 비슷하지만 다름 / 다름.

**Part 4.** `pairs/*.png`: a left and a right version. Some pairs contain a deliberately damaged card: text overlapping text, one block shifted off its alignment line, or one block pushed too close to the next. Open one image at a time and compare text block by text block. For each pair first name the exact block that differs, on which side and how, then choose `left`, `right`, `tie` or `cannot_tell` on composition quality. Judge each pair on its own; the answers need not balance.
Save `{{dir}}/result.json` as `[{"pair":"p01","choice":"left"}, …]` with every pair.

Report defects as `ID | P0~P3 | card | location | problem | direction` (P0 unreadable or missing, P1 structure broken, P2 noticeable, P3 polish). At most 60 lines in total. Save the whole report (Parts 1 to 4 and the defects) as `{{dir}}/report.md` and reply only with "done" and any part you could not do.
