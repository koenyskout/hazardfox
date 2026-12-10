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
def Row.defines (M : Model) (i : Nat) : Bindings → Row → List (Nat × List Inst)
  | β, .assign x ns _ => [(x, ns.map fun n => if n == "" then "" else (β.lookup n).getD "")]
  | β, .choice x ns _ => [(x, ns.map fun n => if n == "" then "" else (β.lookup n).getD "")]
  | β, .forAll n e r => (M.known i e).flatMap fun j => if j == "" then [] else r.defines M i ((n, e, j) :: β)
  | _, .constraint _ => []

structure Op where
  pre : Option Expr
  post : List Row

variable (M : Model) (fp : Nat → List Inst → Bool) (β : Bindings) (i : Nat)

/-- The operation can occur at step `i` with parameters bound by `β`, leading to the state `M.next`.
`fp` is its footprint: the lanes of the instances its parameters name. -/
def Occurs (o : Op) : Prop :=
  -- possible: the precondition holds in the old state
  (match o.pre with | none => True | some p => eval M β p i = .bool true) ∧
  -- no row is false in (old, new)
  (∀ r ∈ o.post, eval M β r.toExpr i ≠ .bool false) ∧
  -- frame: with at least one row, a footprint lane no row defines is unchanged
  (o.post ≠ [] → ∀ x ns, fp x ns = true → (x, ns) ∉ o.post.flatMap (·.defines M i β) →
      M.next i ⟨x, ns⟩ = M.state i ⟨x, ns⟩)

/-- `UNCHANGED x` is the row `x' = x`. -/
def Row.unchanged (x : Nat) (ns : List Name) : Row := .assign x ns (Expr.var x ns false)

theorem unchanged_expr (x : Nat) (ns : List Name) :
    (Row.unchanged x ns).toExpr = Expr.unchanged x ns := rfl

/-- A defining row `x' = e` with known sides fixes the new value: it is the value of `e`. -/
theorem assign_fixes (x : Nat) (e : Expr) (v : Val) (hv : v ≠ .unk)
    (he : eval M β e i = v) (h : eval M β (Row.assign x [] e).toExpr i = .bool true) :
    M.next i ⟨x, []⟩ = v := by
  simp only [Row.toExpr, eval, he, readLane] at h
  by_cases hu : M.next i ⟨x, []⟩ = .unk
  · simp [hu, eqV, Kl.val] at h
  · simp [hu, eqV] at h
    cases hn : M.next i ⟨x, []⟩ <;> cases v <;> simp_all [eqV, Kl.val]

end Hazardfox

namespace Hazardfox

/-! ## Lifetime of a relationship

`Relationship.lifetime` declares how the relationship's predicate may change over time; it is not
asserted as a law, it is *checked* against what the operations' rows can do (`validation/operations.ts`
with `operation/effects.ts`). -/

inductive Lifetime where
  | undecided | comesAndGoes | staysOnceMade | fixed

def made (a b : Val) : Prop := a = .bool false ∧ b = .bool true
def broken (a b : Val) : Prop := a = .bool true ∧ b = .bool false

/-- One step of a predicate lane (old value, new value) is allowed by the declared lifetime. -/
def Lifetime.allows : Lifetime → Val → Val → Prop
  | .undecided, _, _ => True
  | .comesAndGoes, _, _ => True
  | .staysOnceMade, a, b => ¬ broken a b
  | .fixed, a, b => ¬ made a b ∧ ¬ broken a b

/-- What a row can do to a Boolean variable, read off its right-hand side: `make` sets it true, `brk`
sets it false, `either` is not decided by the syntax (an expression, a parameter, the old value). -/
inductive Effect where
  | make | brk | either
  deriving DecidableEq

/-- The literal values a right-hand side for variable `x` can take, through conditionals (`case` is a
chain of them). The variable's own old value (`UNCHANGED x`) changes nothing and contributes no effect. -/
def leaves (x : Nat) : Expr → List Effect
  | .const (.bool true) => [.make]
  | .const (.bool false) => [.brk]
  | .ite _ a b => leaves x a ++ leaves x b
  | .var y [] false => if y = x then [] else [.either]
  | _ => [.either]

/-- With only `make` leaves the value is true, unknown, or (a copy) the variable's old value. -/
theorem eval_make_or_same (M : Model) (β : Bindings) (i x : Nat) (e : Expr)
    (h : ∀ f ∈ leaves x e, f = Effect.make) :
    eval M β e i = .bool true ∨ eval M β e i = .unk ∨ eval M β e i = M.state i ⟨x, []⟩ := by
  induction e generalizing β with
  | const v => cases v with
    | bool b => cases b <;> simp_all [leaves, eval]
    | _ => simp_all [leaves, eval]
  | var y ns p =>
    cases ns with
    | nil =>
      cases p with
      | true => simp [leaves] at h
      | false =>
        by_cases hy : y = x
        · subst hy; right; right; simp [eval, readLane]
        · simp [leaves, hy] at h
    | cons n ns => simp [leaves] at h
  | ite c a b _ iha ihb =>
    simp only [leaves, List.mem_append] at h
    have ha := iha β (fun f hf => h f (Or.inl hf))
    have hb := ihb β (fun f hf => h f (Or.inr hf))
    simp only [eval]
    cases (eval M β c i).asB with
    | none => simp
    | some b => cases b <;> simp [ha, hb]
  | _ => simp [leaves] at h

/-- A row `x' = e` whose literal values are all `true` or the variable's own old value never ends the
relationship: if the row holds, the new value is not an ended one (`broken` needs old `true`, new `false`). -/
theorem make_only_not_broken (M : Model) (β : Bindings) (i x : Nat) (e : Expr)
    (h : ∀ f ∈ leaves x e, f = Effect.make)
    (hrow : eval M β (Row.assign x [] e).toExpr i = .bool true) :
    ¬ broken (M.state i ⟨x, []⟩) (M.next i ⟨x, []⟩) := by
  rcases eval_make_or_same M β i x e h with he | he | he
  · have := assign_fixes M β i x e (.bool true) (by simp) he hrow
    simp [broken, this]
  · simp [Row.toExpr, eval, he, eqV, Kl.val] at hrow
    cases hv : readLane M i x [] β true <;> simp_all [eqV, Kl.val]
  · by_cases hu : M.state i ⟨x, []⟩ = .unk
    · simp [Row.toExpr, eval, he, hu, eqV, Kl.val] at hrow
      cases hv : readLane M i x [] β true <;> simp_all [eqV, Kl.val]
    · have := assign_fixes M β i x e (M.state i ⟨x, []⟩) hu he hrow
      simp [broken, this]
      intro h1 h2
      simp_all

/-- The one-click operations that make / end a relationship have exactly the row shapes the lifetime check classifies. -/
example (x : Nat) : leaves x (Expr.const (.bool true)) = [.make] := rfl
example (x : Nat) : leaves x (Expr.const (.bool false)) = [.brk] := rfl

/-- The one-click operations that make / end a relationship have exactly the row shapes the lifetime check classifies. -/
example (x : Nat) : leaves x (Expr.const (.bool true)) = [.make] := rfl
example (x : Nat) : leaves x (Expr.const (.bool false)) = [.brk] := rfl

end Hazardfox
