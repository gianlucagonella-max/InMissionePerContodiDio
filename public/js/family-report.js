(() => {
  const form = document.getElementById("family-report-form");
  const select = document.getElementById("family-report-family");
  if (!form || !select) return;
  select.addEventListener("change", () => {
    form.submit();
  });
})();
