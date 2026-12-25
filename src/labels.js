export const count_label = (count, one, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`;
