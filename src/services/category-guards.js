async function getCategoryUsage(db, categoryId) {
  const movementRef = await db.get(
    "SELECT COUNT(*) AS count FROM movements WHERE category_id = $1",
    [categoryId]
  );
  const familyExpenseRef = await db.get(
    "SELECT COUNT(*) AS count FROM family_expenses WHERE category_id = $1",
    [categoryId]
  );
  return {
    movementCount: Number(movementRef?.count || 0),
    familyExpenseCount: Number(familyExpenseRef?.count || 0),
  };
}

function canDeleteCategory(usage) {
  return usage.movementCount === 0 && usage.familyExpenseCount === 0;
}

module.exports = {
  getCategoryUsage,
  canDeleteCategory,
};
