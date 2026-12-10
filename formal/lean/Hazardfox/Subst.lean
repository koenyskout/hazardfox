import Hazardfox.Derived

/-!
# Inlining named conditions: renaming preserves meaning

`unfold` replaces a call `Def(a, b)` by the definition's body with the parameters renamed to the argument
instance names (bound names renamed apart). The inlined body is evaluated in the caller's bindings; the
definition itself is evaluated with its parameters bound. This file proves the two agree, i.e. that a call
means its body, provided the renaming does not capture (`Safe`, which `unfold`'s renaming apart guarantees).
-/
namespace Hazardfox

/-- Instance names an expression reads without binding them (`""` marks an end with a single instance, not a name). -/
def Expr.fv : Expr → List Name
  | .var _ ns _ => ns.filter (· != "")
  | .name n => [n]
  | .add a b | .mul a b | .div a b | .eq a b | .lt a b | .and a b | .heldGe a b => a.fv ++ b.fv
  | .not a | .prev a | .heldFor a => a.fv
  | .ite c a b => c.fv ++ a.fv ++ b.fv
  | .some n _ b | .count n _ b => b.fv.filter (· != n)
  | _ => []

/-- Rename the free instance names by `σ`; a binder shadows its own name. -/
def Expr.rename (σ : Name → Name) : Expr → Expr
  | .var x ns p => .var x (ns.map fun n => if n == "" then "" else σ n) p
  | .name n => .name (σ n)
  | .add a b => .add (a.rename σ) (b.rename σ)
  | .mul a b => .mul (a.rename σ) (b.rename σ)
  | .div a b => .div (a.rename σ) (b.rename σ)
  | .eq a b => .eq (a.rename σ) (b.rename σ)
  | .lt a b => .lt (a.rename σ) (b.rename σ)
  | .and a b => .and (a.rename σ) (b.rename σ)
  | .not a => .not (a.rename σ)
  | .prev a => .prev (a.rename σ)
  | .heldFor a => .heldFor (a.rename σ)
  | .heldGe a d => .heldGe (a.rename σ) (d.rename σ)
  | .ite c a b => .ite (c.rename σ) (a.rename σ) (b.rename σ)
  | .some n e b => .some n e (b.rename (fun m => if m = n then n else σ m))
  | .count n e b => .count n e (b.rename (fun m => if m = n then n else σ m))
  | e => e

/-- No capture: a binder's name is not the image of a different free name. -/
def Expr.safe (σ : Name → Name) : Expr → Prop
  | .add a b | .mul a b | .div a b | .eq a b | .lt a b | .and a b | .heldGe a b => a.safe σ ∧ b.safe σ
  | .not a | .prev a | .heldFor a => a.safe σ
  | .ite c a b => c.safe σ ∧ a.safe σ ∧ b.safe σ
  | .some n _ b | .count n _ b =>
      n ≠ "" ∧ (∀ m ∈ b.fv, m ≠ n → σ m ≠ n) ∧ b.safe (fun m => if m = n then n else σ m)
  | _ => True

theorem Bindings.lookup_cons (n : Name) (e : Nat) (j : Inst) (β : Bindings) (m : Name) :
    Bindings.lookup ((n, e, j) :: β) m = if n = m then some j else Bindings.lookup β m := by
  unfold Bindings.lookup
  by_cases h : n = m <;> simp [List.find?_cons, h]

/-- The bindings see the same instances under the renaming, and take the same instances (`taken`): since different
names are different instances, a quantifier in the body ranges over instances other than those the caller has bound. -/
def Agree (M : Model) (σ : Name → Name) (fv : List Name) (β β' : Bindings) : Prop :=
  (∀ m ∈ fv, β'.lookup m = β.lookup (σ m)) ∧ ∀ en, taken M en β' = taken M en β

theorem Agree.mono {M : Model} {σ : Name → Name} {fv fv' : List Name} {β β' : Bindings}
    (h : Agree M σ fv β β') (sub : ∀ m ∈ fv', m ∈ fv) : Agree M σ fv' β β' := ⟨fun m hm => h.1 m (sub m hm), h.2⟩

theorem Agree.cons {M : Model} {σ : Name → Name} {n : Name} {b : Expr} {β β' : Bindings}
    (hn : ∀ m ∈ b.fv, m ≠ n → σ m ≠ n) (e : Nat) (j : Inst)
    (h : Agree M σ (b.fv.filter (· != n)) β β') :
    Agree M (fun m => if m = n then n else σ m) b.fv ((n, e, j) :: β) ((n, e, j) :: β') := by
  refine ⟨?_, ?_⟩
  · intro m hm
    by_cases hmn : m = n
    · subst hmn; simp [Bindings.lookup_cons]
    · have := h.1 m (by simp [List.mem_filter, hm, hmn])
      simp only [Bindings.lookup_cons, hmn, if_false, ne_eq, not_false_eq_true]
      have hs := hn m hm hmn
      rw [if_neg (Ne.symm hs), if_neg (Ne.symm hmn)]
      exact this
  · intro en
    have := h.2 en
    unfold taken at this ⊢
    simp only [List.filter_cons]
    by_cases hr : M.related en e <;> simp [hr, this]

theorem hσ_upd {σ : Name → Name} {n : Name} (hn : n ≠ "") (h : ∀ m, m ≠ "" → σ m ≠ "") :
    ∀ m, m ≠ "" → (fun m => if m = n then n else σ m) m ≠ "" := by
  intro m hm; by_cases h' : m = n <;> simp [h', hn, h m hm]

theorem lookup_getD_map {M : Model} {σ : Name → Name} {ns : List Name} {β β' : Bindings}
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

/-- **Renaming lemma.** Evaluating the renamed body in the caller's bindings equals evaluating the body in a
bindings that bind its parameters to what the arguments denote. -/
theorem eval_rename (M : Model) : ∀ (e : Expr) (σ : Name → Name) (β β' : Bindings) (i : Nat),
    (∀ m, m ≠ "" → σ m ≠ "") → e.safe σ → Agree M σ e.fv β β' →
    eval M β (e.rename σ) i = eval M β' e i := by
  intro e
  induction e with
  | const v => intros; rfl
  | var x ns p =>
    intro σ β β' i hσ _ hA
    have := lookup_getD_map (M := M) hσ hA.1
    simp only [Expr.rename, eval, readLane, this]
  | name n =>
    intro σ β β' i hσ _ hA
    simp [Expr.rename, eval, hA.1 n (by simp [Expr.fv])]
  | param p => intros; rfl
  | since ev => intros; rfl
  | text w => intros; rfl
  | add a b iha ihb | mul a b iha ihb | div a b iha ihb
  | eq a b iha ihb | lt a b iha ihb | and a b iha ihb =>
    intro σ β β' i hσ hs hA
    simp only [Expr.rename, eval, iha σ β β' i hσ hs.1 (hA.mono (by intro m hm; simp_all [Expr.fv])),
      ihb σ β β' i hσ hs.2 (hA.mono (by intro m hm; simp_all [Expr.fv]))]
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
  | heldGe a d iha ihd =>
    intro σ β β' i hσ hs hA
    have hA1 : Agree M σ a.fv β β' := (hA.mono (by intro m hm; simp_all [Expr.fv]))
    have hA2 : Agree M σ d.fv β β' := (hA.mono (by intro m hm; simp_all [Expr.fv]))
    simp only [Expr.rename, eval, ihd σ β β' i hσ hs.2 hA2]
    have : (fun j => (eval M β (a.rename σ) j).asB) = fun j => (eval M β' a j).asB := by
      funext j; rw [iha σ β β' j hσ hs.1 hA1]
    rw [this]
  | ite c a b ihc iha ihb =>
    intro σ β β' i hσ hs hA
    obtain ⟨hsc, hsa, hsb⟩ := hs
    have hA1 : Agree M σ c.fv β β' := (hA.mono (by intro m hm; simp_all [Expr.fv]))
    have hA2 : Agree M σ a.fv β β' := (hA.mono (by intro m hm; simp_all [Expr.fv]))
    have hA3 : Agree M σ b.fv β β' := (hA.mono (by intro m hm; simp_all [Expr.fv]))
    simp only [Expr.rename, eval, ihc σ β β' i hσ hsc hA1, iha σ β β' i hσ hsa hA2, ihb σ β β' i hσ hsb hA3]
  | some n en body ih =>
    intro σ β β' i hσ hs hA
    obtain ⟨hn0, hn, hsb⟩ := hs
    have hc : candidates M en β = candidates M en β' := by unfold candidates; rw [hA.2 en]
    simp only [Expr.rename, eval, hc]
    congr 2
    apply List.map_congr_left
    intro j _
    rw [ih _ ((n, en, j) :: β) ((n, en, j) :: β') i (hσ_upd hn0 hσ) hsb (Agree.cons hn en j (by exact (hA.mono (by intro m hm; simp_all [Expr.fv]))))]
  | count n en body ih =>
    intro σ β β' i hσ hs hA
    obtain ⟨hn0, hn, hsb⟩ := hs
    have hc : candidates M en β = candidates M en β' := by unfold candidates; rw [hA.2 en]
    simp only [Expr.rename, eval, hc]
    have hm : (candidates M en β').map (fun j => (eval M ((n, en, j) :: β) (body.rename fun m => if m = n then n else σ m) i).asB) =
        (candidates M en β').map (fun j => (eval M ((n, en, j) :: β') body i).asB) :=
      List.map_congr_left fun j _ => by
        rw [ih _ ((n, en, j) :: β) ((n, en, j) :: β') i (hσ_upd hn0 hσ) hsb (Agree.cons hn en j (hA.mono (by intro m hm; simp_all [Expr.fv])))]
    simp only [hm]

end Hazardfox
