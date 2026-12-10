import Hazardfox.Derived

/-!
# Operations

Mirrors `src/model/operation/{precondition,postcondition}.ts`. A postcondition is a list of rows, a
TLA+-style action over the old state (`x`) and the new one (`x'`); an occurrence is a pair of states
the rows relate, with a frame condition on the instances the parameters name.
-/
namespace Hazardfox

/-- Surface rows of a postcondition. `assign`, `choice` and `forAll` rows *define* new values; a
`constraint` row is only checked. -/
inductive Row where
  | assign (x : Nat) (ns : List Name) (e : Expr)          -- x' = e
  | choice (x : Nat) (ns : List Name) (set : List Expr)   -- x' in {…}
  | forAll (n : Name) (e : Nat) (r : Row)                  -- all n in E: r
  | constraint (e : Expr)

/-- A row as a formula over the two states. `UNCHANGED x` is `assign x ns (var x ns false)`. -/
def Row.toExpr : Row → Expr
  | .assign x ns e => Expr.eq (Expr.var x ns true) e
  | .choice x ns set => Expr.inSet (Expr.var x ns true) set
  | .forAll n e r => Expr.all n e r.toExpr
  | .constraint e => e

/-- The lanes a row defines at step `i` (instance names of the quantifiers resolved). -/
def Row.defines (M : Model) (i : Nat) : Scope → Row → List (Nat × List Inst)
  | β, .assign x ns _ => [(x, ns.map fun n => if n == "" then "" else (β.lookup n).getD "")]
  | β, .choice x ns _ => [(x, ns.map fun n => if n == "" then "" else (β.lookup n).getD "")]
  | β, .forAll n e r => (M.inst i e).flatMap fun j => if j == "" then [] else r.defines M i ((n, e, j) :: β)
  | _, .constraint _ => []

structure Op where
  pre : Option Expr
  post : List Row

variable (M : Model) (fp : Nat → List Inst → Bool) (β : Scope) (i : Nat)

/-- The operation can occur at step `i` with parameters bound by `β`, leading to the state `M.next`.
`fp` is its footprint: the lanes of the instances its parameters name. -/
def Occurs (o : Op) : Prop :=
  -- possible: the precondition holds in the old state
  (match o.pre with | none => True | some p => eval M β p i = .bool true) ∧
  -- no row is false in (old, new)
  (∀ r ∈ o.post, eval M β r.toExpr i ≠ .bool false) ∧
  -- frame: with at least one row, a footprint lane no row defines is unchanged
  (o.post ≠ [] → ∀ x ns, fp x ns = true → (x, ns) ∉ o.post.flatMap (·.defines M i β) →
      M.next i x ns = M.lane i x ns)

/-- `UNCHANGED x` is the row `x' = x`. -/
def Row.unchanged (x : Nat) (ns : List Name) : Row := .assign x ns (Expr.var x ns false)

theorem unchanged_expr (x : Nat) (ns : List Name) :
    (Row.unchanged x ns).toExpr = Expr.unchanged x ns := rfl

/-- A defining row `x' = e` with known sides fixes the new value: it is the value of `e`. -/
theorem assign_fixes (x : Nat) (e : Expr) (v : Val) (hv : v ≠ .unk)
    (he : eval M β e i = v) (h : eval M β (Row.assign x [] e).toExpr i = .bool true) :
    M.next i x [] = v := by
  simp only [Row.toExpr, eval, he, readLane] at h
  by_cases hu : M.next i x [] = .unk
  · simp [hu, eqV, Kl.val] at h
  · simp [hu, eqV] at h
    cases hn : M.next i x [] <;> cases v <;> simp_all [eqV, Kl.val]

end Hazardfox
