const examples = [
  { file: "img/p13/card-example-portrait.webp", label: "Один человек" },
  { file: "img/p13/card-example-team.webp", label: "Групповое фото" },
];

export function createCardExamples({ h, state, effect, picture, art }) {
  return function CardExamples({ bg, tx }) {
    const [images, setImages] = state([]);
    effect(() => {
      let active = true;
      Promise.all(examples.map(({ file }) => picture(6, { photo: art[file], bg, tx, cutout: true })))
        .then((result) => { if (active) setImages(result); })
        .catch(() => { if (active) setImages(null); });
      return () => { active = false; };
    }, [bg, tx]);
    return h("section", { className: "cardExamples stack", "aria-label": "Примеры открыток" },
      h("h4", null, "Примеры открыток"), images
        ? h("div", { className: "cardExamplesGrid", "aria-busy": !images.length }, examples.map(({ label }, i) =>
          h("figure", { key: label },
            h("div", { className: "cardExamplePreview" }, images[i] && h("img", { src: images[i], alt: label + " на новогодней открытке" })),
            h("figcaption", null, label))))
        : h("p", { role: "status" }, "Не удалось загрузить примеры. Ты можешь сделать открытку со своим фото."));
  };
}
