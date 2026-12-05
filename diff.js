function lines(text) {
  if (!text) return [];
  const result = text.replace(/\r\n/g, '\n').split('\n');
  if (result.at(-1) === '') result.pop();
  return result;
}

function lineChanges(before, after) {
  const oldLines = lines(before);
  const newLines = lines(after);
  const oldCount = oldLines.length;
  const newCount = newLines.length;
  const added = [];
  const removed = [];
  if (before === after) return { added, removed };

  // Very large practice blocks get a bounded comparison instead of a large matrix.
  if (oldCount * newCount > 250000) {
    let first = 0;
    while (first < oldCount && first < newCount && oldLines[first] === newLines[first]) first++;
    let oldEnd = oldCount;
    let newEnd = newCount;
    while (oldEnd > first && newEnd > first && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
      oldEnd--;
      newEnd--;
    }
    for (let i = first; i < oldEnd; i++) removed.push({ at: first, text: oldLines[i] });
    for (let j = first; j < newEnd; j++) added.push(j);
    return { added, removed };
  }

  const width = newCount + 1;
  const table = new Uint16Array((oldCount + 1) * width);
  for (let i = oldCount - 1; i >= 0; i--) {
    for (let j = newCount - 1; j >= 0; j--) {
      const index = i * width + j;
      table[index] = oldLines[i] === newLines[j]
        ? table[(i + 1) * width + j + 1] + 1
        : Math.max(table[(i + 1) * width + j], table[index + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < oldCount || j < newCount) {
    if (i < oldCount && j < newCount && oldLines[i] === newLines[j]) {
      i++;
      j++;
    } else if (i < oldCount && (j === newCount || table[(i + 1) * width + j] >= table[i * width + j + 1])) {
      removed.push({ at: j, text: oldLines[i] });
      i++;
    } else {
      added.push(j);
      j++;
    }
  }
  return { added, removed };
}

module.exports = { lineChanges };
