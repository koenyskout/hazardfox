import Hazardfox.Core

/-!
# Derived forms

Every construct of `Expr` in the implementation that is not in `Hazardfox.Expr` is defined here as a
shorthand over the core, and its meaning is proved to be the one `eval.ts` gives it.
-/
namespace Hazardfox

namespace Kl
/-- `kleeneOr([!a, b])` in the implementation: Kleene's strong implication. -/
def imp : Kl → Kl → Kl
  | some false, _ => some true
  | _, some true => some true
  | some true, some false => some false
  | _, _ => none

/-- Kleene's strong equivalence: unknown as soon as a side is unknown. -/
def iff : Kl → Kl → Kl
  | some a, some b => some (a == b)
  | _, _ => none
end Kl

namespace Expr

/-- A hole of an incomplete condition: unknown (it differs from `?` only in typing, where it fits every sort). -/
def hole : Expr := Expr.const .unk
def tt : Expr := Expr.const (.bool true)
def ff : Expr := Expr.const (.bool false)

def or (a b : Expr) : Expr := Expr.not (Expr.and (Expr.not a) (Expr.not b))
def imp (a b : Expr) : Expr := or (Expr.not a) b
def iff (a b : Expr) : Expr := Expr.and (imp a b) (imp b a)
def ne (a b : Expr) : Expr := Expr.not (Expr.eq a b)
def gt (a b : Expr) : Expr := Expr.lt b a
def le (a b : Expr) : Expr := Expr.not (Expr.lt b a)
def ge (a b : Expr) : Expr := Expr.not (Expr.lt a b)
def between (e lo hi : Expr) : Expr := Expr.and (ge e lo) (le e hi)

def orN (xs : List Expr) : Expr := xs.foldr or ff
/-- `e in {s₁, …, sₙ}` -/
def inSet (e : Expr) (set : List Expr) : Expr := orN (set.map (Expr.eq e))

def all (n : Name) (e : Nat) (b : Expr) : Expr := Expr.not (Expr.some n e (Expr.not b))
/-- `some distinct a, b in E: φ`: two names of one entity that stand for different instances (bound names may
coincide otherwise). `all distinct` assumes the inequality instead. -/
def someDistinct (a b : Name) (e : Nat) (φ : Expr) : Expr := Expr.some a e (Expr.some b e (Expr.and (ne (Expr.name a) (Expr.name b)) φ))
def allDistinct (a b : Name) (e : Nat) (φ : Expr) : Expr := all a e (all b e (imp (ne (Expr.name a) (Expr.name b)) φ))
def noneOf (n : Name) (e : Nat) (b : Expr) : Expr := Expr.not (Expr.some n e b)

def zero : Expr := Expr.const (.num 0)
def sub (a b : Expr) : Expr := Expr.add a (Expr.mul (Expr.const (.num (-1))) b)
def min (a b : Expr) : Expr := Expr.ite (Expr.lt a b) a b
def max (a b : Expr) : Expr := Expr.ite (Expr.lt a b) b a
def abs (a : Expr) : Expr := Expr.ite (Expr.lt a zero) (sub zero a) a

/-- `match on with vs₁ → e₁; …` (on an enumeration state or a yes/no value): the first arm listing the value gives
the result; none: unknown. -/
def caseOn (on : Expr) : List (List Val × Expr) → Expr
  | [] => hole
  | (vs, e) :: rest => Expr.ite (inSet on (vs.map Expr.const)) e (caseOn on rest)

/-- `UNCHANGED x` (postconditions) -/
def unchanged (x : Nat) (ns : List Name) : Expr := Expr.eq (Expr.var x ns true) (Expr.var x ns false)

end Expr

variable (M : Model) (β : Bindings) (i : Nat)

/-! ### Kleene identities -/
theorem Kl.or_def : ∀ x y : Kl, Kl.not (Kl.and (Kl.not x) (Kl.not y)) = Kl.or x y := by
  rintro (_ | ⟨_ | _⟩) (_ | ⟨_ | _⟩) <;> rfl
theorem Kl.imp_def : ∀ x y : Kl, Kl.or (Kl.not x) y = Kl.imp x y := by
  rintro (_ | ⟨_ | _⟩) (_ | ⟨_ | _⟩) <;> rfl
theorem Kl.iff_def : ∀ x y : Kl, Kl.and (Kl.imp x y) (Kl.imp y x) = Kl.iff x y := by
  rintro (_ | ⟨_ | _⟩) (_ | ⟨_ | _⟩) <;> rfl
theorem Kl.not_not : ∀ x : Kl, Kl.not (Kl.not x) = x := by
  rintro (_ | ⟨_ | _⟩) <;> rfl
theorem Kl.orList_def (xs : List Kl) : Kl.orList xs = Kl.not (Kl.andList (xs.map Kl.not)) := by
  induction xs with
  | nil => rfl
  | cons x xs ih =>
    have h : ∀ x y : Kl, Kl.or x y = Kl.not (Kl.and (Kl.not x) (Kl.not y)) := by
      rintro (_ | ⟨_ | _⟩) (_ | ⟨_ | _⟩) <;> rfl
    simp only [Kl.orList, Kl.andList, List.foldr_cons, List.map_cons] at *
    rw [ih, h, Kl.not_not]
theorem Kl.andList_def (xs : List Kl) : Kl.andList xs = Kl.not (Kl.orList (xs.map Kl.not)) := by
  have := Kl.orList_def (xs.map Kl.not)
  rw [List.map_map] at this
  have hc : (Kl.not ∘ Kl.not) = id := by funext x; exact Kl.not_not x
  rw [hc, List.map_id] at this
  rw [this, Kl.not_not]

/-! ### Boolean connectives -/
theorem eval_or (a b : Expr) :
    eval M β (Expr.or a b) i = (Kl.or (eval M β a i).asB (eval M β b i).asB).val := by
  simp only [Expr.or, eval, asB_val, Kl.or_def]

theorem eval_imp (a b : Expr) :
    eval M β (Expr.imp a b) i = (Kl.imp (eval M β a i).asB (eval M β b i).asB).val := by
  simp only [Expr.imp, eval_or, eval, asB_val, Kl.imp_def]

theorem eval_iff (a b : Expr) :
    eval M β (Expr.iff a b) i = (Kl.iff (eval M β a i).asB (eval M β b i).asB).val := by
  simp only [Expr.iff, eval_imp, eval, asB_val, Kl.iff_def]

/-! ### Comparisons -/
theorem eval_ne (a b : Expr) :
    eval M β (Expr.ne a b) i = (Kl.not (eqV (eval M β a i) (eval M β b i))).val := by
  simp only [Expr.ne, eval, asB_val]

theorem eval_le_num (x y : Rat) :
    eval M β (Expr.le (Expr.const (.num x)) (Expr.const (.num y))) i = .bool (decide (x ≤ y)) := by
  by_cases h : y < x
  · have h2 : ¬ x ≤ y := fun h2 => absurd h (Rat.not_lt.mpr h2)
    simp [Expr.le, eval, ltV, Kl.not, Kl.val, Val.asB, h, h2]
  · have h2 : x ≤ y := Rat.not_lt.mp h
    simp [Expr.le, eval, ltV, Kl.not, Kl.val, Val.asB, h, h2]

theorem eval_gt_num (x y : Rat) :
    eval M β (Expr.gt (Expr.const (.num x)) (Expr.const (.num y))) i = .bool (decide (y < x)) := by
  simp [Expr.gt, eval, ltV, Kl.val]

/-- `between` is the Kleene conjunction of its two bounds: false as soon as one bound decides, unknown only if no bound decides. -/
theorem eval_between (e lo hi : Expr) :
    eval M β (Expr.between e lo hi) i =
      (Kl.and (Kl.not (ltV M.ord (eval M β e i) (eval M β lo i)))
              (Kl.not (ltV M.ord (eval M β hi i) (eval M β e i)))).val := by
  simp [Expr.between, Expr.ge, Expr.le, eval]

/-! ### Sets -/
theorem eval_orN (xs : List Expr) :
    eval M β (Expr.orN xs) i = (Kl.orList (xs.map fun x => (eval M β x i).asB)).val := by
  induction xs with
  | nil => rfl
  | cons x xs ih =>
    simp only [Expr.orN, List.foldr_cons, List.map_cons, Kl.orList] at *
    rw [eval_or, ih, asB_val]

theorem eval_inSet (e : Expr) (set : List Expr) :
    eval M β (Expr.inSet e set) i =
      (Kl.orList (set.map fun s => eqV (eval M β e i) (eval M β s i))).val := by
  simp only [Expr.inSet, eval_orN, List.map_map, Function.comp_def, eval, asB_val]

/-! ### Quantifiers -/
theorem eval_all (n : Name) (e : Nat) (b : Expr) :
    eval M β (Expr.all n e b) i = (Kl.andList ((candidates M e β i).map fun j => (eval M ((n, e, j) :: β) b i).asB)).val := by
  simp only [Expr.all, eval, asB_val, List.map_map, Function.comp_def]
  rw [Kl.andList_def]
  simp [List.map_map, Function.comp_def]

theorem eval_noneOf (n : Name) (e : Nat) (b : Expr) :
    eval M β (Expr.noneOf n e b) i = (Kl.not (Kl.orList ((candidates M e β i).map fun j => (eval M ((n, e, j) :: β) b i).asB))).val := by
  simp [Expr.noneOf, eval, asB_val]

/-- Over no candidate, `some` is false and `all` true (the standard empty domain). -/
theorem eval_some_empty (n : Name) (e : Nat) (b : Expr) (h : candidates M e β i = []) :
    eval M β (Expr.some n e b) i = .bool false ∧ eval M β (Expr.all n e b) i = .bool true := by
  simp [eval_all, eval, h, Kl.orList, Kl.andList, Kl.val]

/-! ### Numbers -/
theorem eval_min_num (x y : Rat) :
    eval M β (Expr.min (Expr.const (.num x)) (Expr.const (.num y))) i = .num (if x < y then x else y) := by
  by_cases h : x < y <;> simp [Expr.min, eval, ltV, Kl.val, Val.asB, h]

theorem eval_max_num (x y : Rat) :
    eval M β (Expr.max (Expr.const (.num x)) (Expr.const (.num y))) i = .num (if x < y then y else x) := by
  by_cases h : x < y <;> simp [Expr.max, eval, ltV, Kl.val, Val.asB, h]

theorem eval_sub (a b : Expr) :
    eval M β (Expr.sub a b) i = arith (fun x y => some (x - y)) (eval M β a i) (eval M β b i) := by
  simp only [Expr.sub, eval]
  cases eval M β a i <;> cases eval M β b i <;> simp [arith]
  grind

theorem eval_abs_num (x : Rat) :
    eval M β (Expr.abs (Expr.const (.num x))) i = .num (if x < 0 then 0 - x else x) := by
  by_cases h : x < 0 <;> simp [Expr.abs, Expr.zero, eval_sub, eval, ltV, Kl.val, Val.asB, arith, h]

/-! ### `match` -/
theorem orList_eqV_hit (s : Val) (hk : s ≠ .unk) (vs : List Val) (hs : s ∈ vs) :
    Kl.orList (vs.map fun v => eqV s v) = some true := by
  induction vs with
  | nil => cases hs
  | cons v vs ih =>
    by_cases hv : s = v
    · subst hv; cases s <;> simp_all [Kl.orList, eqV, Kl.or]
    · have hs' : s ∈ vs := by simpa [hv] using hs
      have h := ih hs'
      simp only [List.map_cons, Kl.orList, List.foldr_cons] at *
      rw [h]
      cases eqV s v with
      | none => rfl
      | some b => cases b <;> rfl

/-- The first arm that lists the (known) value gives the result; this holds for enumeration states and yes/no values alike. -/
theorem eval_caseOn_hit (on : Expr) (s : Val) (hk : s ≠ .unk) (vs : List Val) (e : Expr)
    (rest : List (List Val × Expr)) (hon : eval M β on i = s) (hs : s ∈ vs) :
    eval M β (Expr.caseOn on ((vs, e) :: rest)) i = eval M β e i := by
  have h : eval M β (Expr.inSet on (vs.map Expr.const)) i = .bool true := by
    rw [eval_inSet, hon, List.map_map]
    have := orList_eqV_hit s hk vs hs
    simpa [Function.comp_def, eval, Kl.val] using congrArg Kl.val this
  simp [Expr.caseOn, eval, h, Val.asB]

/-- A value no arm lists gives unknown (the typing makes arms exhaustive, so this does not happen in a typed condition). -/
theorem eval_caseOn_nil (on : Expr) : eval M β (Expr.caseOn on []) i = .unk := rfl

/-! ### Calls of named conditions are inlined, so they add nothing to the semantics; see formal/hazardfox.tex §4.5. -/

end Hazardfox
