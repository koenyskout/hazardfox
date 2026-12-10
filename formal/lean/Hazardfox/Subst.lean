import Hazardfox.Derived

/-!
# Inlining named conditions: renaming preserves meaning

`unfold` replaces a call `Def(a, b)` by the definition's body with the parameters renamed to the argument
instance names (bound names renamed apart). The inlined body is evaluated in the caller's scope; the
definition itself is evaluated with its parameters bound. This file proves the two agree, i.e. that a call
means its body, provided the renaming does not capture (`Safe`, which `unfold`'s renaming apart guarantees).
-/
namespace Hazardfox

/-- Instance names an expression reads without binding them (`""` is the aggregate lane, not a name). -/
def Expr.fv : Expr → List Name
  | .var _ ns _ => ns.filter (· != "")
  | .name n => [n]
  | .add a b | .sub a b | .mul a b | .div a b | .eq a b | .lt a b | .and a b => a.fv ++ b.fv
  | .not a | .prev a | .heldFor a => a.fv
  | .ite c a b => c.fv ++ a.fv ++ b.fv
  | .some n _ b | .count n _ b => b.fv.filter (· != n)
  | _ => []

/-- Rename the free instance names by `σ`; a binder shadows its own name. -/
def Expr.rename (σ : Name → Name) : Expr → Expr
  | .var x ns p => .var x (ns.map fun n => if n == "" then "" else σ n) p
  | .name n => .name (σ n)
  | .add a b => .add (a.rename σ) (b.rename σ)
  | .sub a b => .sub (a.rename σ) (b.rename σ)
  | .mul a b => .mul (a.rename σ) (b.rename σ)
  | .div a b => .div (a.rename σ) (b.rename σ)
  | .eq a b => .eq (a.rename σ) (b.rename σ)
  | .lt a b => .lt (a.rename σ) (b.rename σ)
  | .and a b => .and (a.rename σ) (b.rename σ)
  | .not a => .not (a.rename σ)
  | .prev a => .prev (a.rename σ)
  | .heldFor a => .heldFor (a.rename σ)
  | .ite c a b => .ite (c.rename σ) (a.rename σ) (b.rename σ)
  | .some n e b => .some n e (b.rename (fun m => if m = n then n else σ m))
  | .count n e b => .count n e (b.rename (fun m => if m = n then n else σ m))
  | e => e

/-- No capture: a binder's name is not the image of a different free name. -/
def Expr.safe (σ : Name → Name) : Expr → Prop
  | .add a b | .sub a b | .mul a b | .div a b | .eq a b | .lt a b | .and a b => a.safe σ ∧ b.safe σ
  | .not a | .prev a | .heldFor a => a.safe σ
  | .ite c a b => c.safe σ ∧ a.safe σ ∧ b.safe σ
  | .some n _ b | .count n _ b =>
      n ≠ "" ∧ (∀ m ∈ b.fv, m ≠ n → σ m ≠ n) ∧ b.safe (fun m => if m = n then n else σ m)
  | _ => True

theorem Scope.lookup_cons (n : Name) (e : Nat) (j : Inst) (β : Scope) (m : Name) :
    Scope.lookup ((n, e, j) :: β) m = if n = m then some j else Scope.lookup β m := by
  unfold Scope.lookup
  by_cases h : n = m <;> simp [List.find?_cons, h]

/-- The scopes see the same instances under the renaming, and bind the same entities. -/
def Agree (M : Model) (σ : Name → Name) (fv : List Name) (β β' : Scope) : Prop :=
  (∀ m ∈ fv, β'.lookup m = β.lookup (σ m)) ∧
  ∀ en, (β'.filter fun b => M.rel en b.2.1).map (·.2.2) = (β.filter fun b => M.rel en b.2.1).map (·.2.2)

theorem Agree.cons {M : Model} {σ : Name → Name} {n : Name} {b : Expr} {β β' : Scope}
    (hn : ∀ m ∈ b.fv, m ≠ n → σ m ≠ n) (e : Nat) (j : Inst)
    (h : Agree M σ (b.fv.filter (· != n)) β β') :
    Agree M (fun m => if m = n then n else σ m) b.fv ((n, e, j) :: β) ((n, e, j) :: β') := by
  refine ⟨?_, ?_⟩
  · intro m hm
    by_cases hmn : m = n
    · subst hmn; simp [Scope.lookup_cons]
    · have := h.1 m (by simp [List.mem_filter, hm, hmn])
      simp only [Scope.lookup_cons, hmn, if_false, ne_eq, not_false_eq_true]
      have hs := hn m hm hmn
      rw [if_neg (Ne.symm hs), if_neg (Ne.symm hmn)]
      exact this
  · intro en
    have := h.2 en
    simp only [List.filter_cons]
    by_cases hr : M.rel en e <;> simp [hr, this]

theorem hσ_upd {σ : Name → Name} {n : Name} (hn : n ≠ "") (h : ∀ m, m ≠ "" → σ m ≠ "") :
    ∀ m, m ≠ "" → (fun m => if m = n then n else σ m) m ≠ "" := by
  intro m hm; by_cases h' : m = n <;> simp [h', hn, h m hm]

theorem lookup_getD_map {M : Model} {σ : Name → Name} {ns : List Name} {β β' : Scope}
    (hσ : ∀ m, m ≠ "" → σ m ≠ "") (h : ∀ m ∈ ns.filter (· != ""), β'.lookup m = β.lookup (σ m)) :
    (ns.map fun n => if n == "" then "" else (β'.lookup n).getD "") =
    ((ns.map fun n => if n == "" then "" else σ n).map fun n => if n == "" then "" else (β.lookup n).getD "") := by
  rw [List.map_map]
  apply List.map_congr_left
  intro n hn
  by_cases h0 : n = ""
  · simp [h0]
  · have := h n (by simp [List.mem_filter, hn, h0])
    have h1 : (σ n == "") = false := by simpa using hσ n h0
    have h2 := hσ n h0
    simp [h0, h1, this, h2]

theorem any_map_rename {σ : Name → Name} (hσ : ∀ m, m ≠ "" → σ m ≠ "") (ns : List Name) :
    (ns.map fun n => if n == "" then "" else σ n).any (· != "") = ns.any (· != "") := by
  induction ns with
  | nil => rfl
  | cons n ns ih =>
    simp only [List.map_cons, List.any_cons, ih]
    by_cases h0 : n = ""
    · simp [h0]
    · have h1 := hσ n h0
      have h2 : (σ n != "") = true := by simpa using h1
      have h3 : (n != "") = true := by simpa using h0
      simp [h0, h2, h3]

/-- **Renaming lemma.** Evaluating the renamed body in the caller's scope equals evaluating the body in a
scope that binds its parameters to what the arguments denote. -/
theorem eval_rename (M : Model) : ∀ (e : Expr) (σ : Name → Name) (β β' : Scope) (i : Nat),
    (∀ m, m ≠ "" → σ m ≠ "") → e.safe σ → Agree M σ e.fv β β' →
    eval M β (e.rename σ) i = eval M β' e i := by
  intro e
  induction e with
  | const v => intros; rfl
  | var x ns p =>
    intro σ β β' i hσ _ hA
    have := lookup_getD_map (M := M) hσ hA.1
    simp only [Expr.rename, eval, readLane, any_map_rename hσ, this]
  | name n =>
    intro σ β β' i hσ _ hA
    simp [Expr.rename, eval, hA.1 n (by simp [Expr.fv])]
  | param p => intros; rfl
  | hole => intros; rfl
  | since ev => intros; rfl
  | text w => intros; rfl
  | add a b iha ihb =>
    intro σ β β' i hσ hs hA
    obtain ⟨hsa, hsb⟩ := hs
    have hA1 : Agree M σ a.fv β β' := ⟨fun m hm => hA.1 m (by simp [Expr.fv, hm]), hA.2⟩
    have hA2 : Agree M σ b.fv β β' := ⟨fun m hm => hA.1 m (by simp [Expr.fv, hm]), hA.2⟩
    simp only [Expr.rename, eval, iha σ β β' i hσ hsa hA1, ihb σ β β' i hσ hsb hA2]
  | sub a b iha ihb =>
    intro σ β β' i hσ hs hA
    obtain ⟨hsa, hsb⟩ := hs
    have hA1 : Agree M σ a.fv β β' := ⟨fun m hm => hA.1 m (by simp [Expr.fv, hm]), hA.2⟩
    have hA2 : Agree M σ b.fv β β' := ⟨fun m hm => hA.1 m (by simp [Expr.fv, hm]), hA.2⟩
    simp only [Expr.rename, eval, iha σ β β' i hσ hsa hA1, ihb σ β β' i hσ hsb hA2]
  | mul a b iha ihb =>
    intro σ β β' i hσ hs hA
    obtain ⟨hsa, hsb⟩ := hs
    have hA1 : Agree M σ a.fv β β' := ⟨fun m hm => hA.1 m (by simp [Expr.fv, hm]), hA.2⟩
    have hA2 : Agree M σ b.fv β β' := ⟨fun m hm => hA.1 m (by simp [Expr.fv, hm]), hA.2⟩
    simp only [Expr.rename, eval, iha σ β β' i hσ hsa hA1, ihb σ β β' i hσ hsb hA2]
  | div a b iha ihb =>
    intro σ β β' i hσ hs hA
    obtain ⟨hsa, hsb⟩ := hs
    have hA1 : Agree M σ a.fv β β' := ⟨fun m hm => hA.1 m (by simp [Expr.fv, hm]), hA.2⟩
    have hA2 : Agree M σ b.fv β β' := ⟨fun m hm => hA.1 m (by simp [Expr.fv, hm]), hA.2⟩
    simp only [Expr.rename, eval, iha σ β β' i hσ hsa hA1, ihb σ β β' i hσ hsb hA2]
  | eq a b iha ihb =>
    intro σ β β' i hσ hs hA
    obtain ⟨hsa, hsb⟩ := hs
    have hA1 : Agree M σ a.fv β β' := ⟨fun m hm => hA.1 m (by simp [Expr.fv, hm]), hA.2⟩
    have hA2 : Agree M σ b.fv β β' := ⟨fun m hm => hA.1 m (by simp [Expr.fv, hm]), hA.2⟩
    simp only [Expr.rename, eval, iha σ β β' i hσ hsa hA1, ihb σ β β' i hσ hsb hA2]
  | lt a b iha ihb =>
    intro σ β β' i hσ hs hA
    obtain ⟨hsa, hsb⟩ := hs
    have hA1 : Agree M σ a.fv β β' := ⟨fun m hm => hA.1 m (by simp [Expr.fv, hm]), hA.2⟩
    have hA2 : Agree M σ b.fv β β' := ⟨fun m hm => hA.1 m (by simp [Expr.fv, hm]), hA.2⟩
    simp only [Expr.rename, eval, iha σ β β' i hσ hsa hA1, ihb σ β β' i hσ hsb hA2]
  | and a b iha ihb =>
    intro σ β β' i hσ hs hA
    obtain ⟨hsa, hsb⟩ := hs
    have hA1 : Agree M σ a.fv β β' := ⟨fun m hm => hA.1 m (by simp [Expr.fv, hm]), hA.2⟩
    have hA2 : Agree M σ b.fv β β' := ⟨fun m hm => hA.1 m (by simp [Expr.fv, hm]), hA.2⟩
    simp only [Expr.rename, eval, iha σ β β' i hσ hsa hA1, ihb σ β β' i hσ hsb hA2]
  | not a ih =>
    intro σ β β' i hσ hs hA
    simp only [Expr.rename, eval, ih σ β β' i hσ hs hA]
  | prev a ih =>
    intro σ β β' i hσ hs hA
    cases i with
    | zero => simp [Expr.rename, eval]
    | succ j => simp only [Expr.rename, eval, ih σ β β' j hσ hs hA]
  | heldFor a ih =>
    intro σ β β' i hσ hs hA
    simp only [Expr.rename, eval, ih σ β β' i hσ hs hA]
    have : (fun j => (eval M β (a.rename σ) j).asB) = fun j => (eval M β' a j).asB := by
      funext j; rw [ih σ β β' j hσ hs hA]
    rw [this]
  | ite c a b ihc iha ihb =>
    intro σ β β' i hσ hs hA
    obtain ⟨hsc, hsa, hsb⟩ := hs
    have hA1 : Agree M σ c.fv β β' := ⟨fun m hm => hA.1 m (by simp [Expr.fv, hm]), hA.2⟩
    have hA2 : Agree M σ a.fv β β' := ⟨fun m hm => hA.1 m (by simp [Expr.fv, hm]), hA.2⟩
    have hA3 : Agree M σ b.fv β β' := ⟨fun m hm => hA.1 m (by simp [Expr.fv, hm]), hA.2⟩
    simp only [Expr.rename, eval, ihc σ β β' i hσ hsc hA1, iha σ β β' i hσ hsa hA2, ihb σ β β' i hσ hsb hA3]
  | some n en body ih =>
    intro σ β β' i hσ hs hA
    obtain ⟨hn0, hn, hsb⟩ := hs
    have hc : candidates M i en β = candidates M i en β' := by unfold candidates; rw [hA.2 en]
    simp only [Expr.rename, eval, hc]
    cases candidates M i en β' with
    | none => rfl
    | some js =>
      simp only
      congr 2
      apply List.map_congr_left
      intro j _
      rw [ih _ ((n, en, j) :: β) ((n, en, j) :: β') i (hσ_upd hn0 hσ) hsb (Agree.cons hn en j (by exact ⟨fun m hm => hA.1 m (by simp [Expr.fv, hm]), hA.2⟩))]
  | count n en body ih =>
    intro σ β β' i hσ hs hA
    obtain ⟨hn0, hn, hsb⟩ := hs
    have ht : (β.filter fun b => M.rel en b.2.1).map (·.2.2) = (β'.filter fun b => M.rel en b.2.1).map (·.2.2) := (hA.2 en).symm
    simp only [Expr.rename, eval, ht]
    have : ∀ j ∈ (M.inst i en).filter (· ∉ (β'.filter fun b => M.rel en b.2.1).map (·.2.2)),
        (eval M ((n, en, j) :: β) (body.rename fun m => if m = n then n else σ m) i) = eval M ((n, en, j) :: β') body i := by
      intro j _
      exact ih _ ((n, en, j) :: β) ((n, en, j) :: β') i (hσ_upd hn0 hσ) hsb (Agree.cons hn en j ⟨fun m hm => hA.1 m (by simp [Expr.fv, hm]), hA.2⟩)
    have hm : ((M.inst i en).filter (· ∉ (β'.filter fun b => M.rel en b.2.1).map (·.2.2))).map
          (fun j => (eval M ((n, en, j) :: β) (body.rename fun m => if m = n then n else σ m) i).asB) =
        ((M.inst i en).filter (· ∉ (β'.filter fun b => M.rel en b.2.1).map (·.2.2))).map
          (fun j => (eval M ((n, en, j) :: β') body i).asB) :=
      List.map_congr_left fun j hj => by rw [this j hj]
    simp only [hm]

end Hazardfox
