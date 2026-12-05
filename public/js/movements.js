(() => {
  const kindSelect = document.getElementById("movement-kind");
  const categorySelect = document.getElementById("movement-category");
  if (!kindSelect || !categorySelect) return;
  const syncCategoryOptions = () => {
    const activeKind = kindSelect.value;
    let firstVisible = null;
    [...categorySelect.options].forEach((option) => {
      const visible = option.dataset.kind === activeKind;
      option.hidden = !visible;
      option.disabled = !visible;
      if (visible && !firstVisible) firstVisible = option;
    });
    if (categorySelect.selectedOptions[0]?.disabled && firstVisible) {
      categorySelect.value = firstVisible.value;
    }
  };
  kindSelect.addEventListener("change", syncCategoryOptions);
  syncCategoryOptions();
})();
