import Hazardfox.Operations

/-!
# Operations with disjoint footprints commute

An operation (relation between an old and a new state) that changes only lanes in its footprint `F` and
neither reads nor writes lanes in `G` is *independent* of `G`. Two independent operations with disjoint
footprints can be applied in either order with the same result, so a search over operation sequences
(`reach`) needs to explore only one order of such a pair.
-/
namespace Hazardfox
open Classical

abbrev Action := State → State → Prop

/-- Take the lanes of `G` from `u`, the others from `s`. -/
noncomputable def upd (s u : State) (G : Lane → Prop) : State := fun l => if G l then u l else s l

/-- `A` changes only lanes of `F` (the frame condition). -/
def Frames (A : Action) (F : Lane → Prop) : Prop := ∀ s s', A s s' → ∀ l, ¬F l → s' l = s l

/-- `A` neither reads nor writes `G`: replacing those lanes (in both states) does not change whether it holds. -/
def Indep (A : Action) (G : Lane → Prop) : Prop := ∀ s s' u, A s s' ↔ A (upd s u G) (upd s' u G)

theorem commute {A B : Action} {FA FB : Lane → Prop} (hdisj : ∀ l, ¬(FA l ∧ FB l))
    (hAf : Frames A FA) (hBf : Frames B FB) (hAi : Indep A FB) (hBi : Indep B FA) (s s'' : State) :
    (∃ m, A s m ∧ B m s'') ↔ (∃ m, B s m ∧ A m s'') := by
  constructor
  · rintro ⟨m, hA, hB⟩
    refine ⟨upd s s'' FB, ?_, ?_⟩
    · have h1 := (hBi m s'' s).1 hB
      have e1 : upd m s FA = s := by
        funext l; unfold upd; by_cases h : FA l
        · simp [h]
        · simp [h, hAf s m hA l h]
      have e2 : upd s'' s FA = upd s s'' FB := by
        funext l; unfold upd
        by_cases ha : FA l
        · have : ¬FB l := fun hb => hdisj l ⟨ha, hb⟩
          simp [ha, this]
        · by_cases hb : FB l
          · simp [ha, hb]
          · simp [ha, hb, hBf m s'' hB l hb, hAf s m hA l ha]
      rwa [e1, e2] at h1
    · have h1 := (hAi s m s'').1 hA
      have e : upd m s'' FB = s'' := by
        funext l; unfold upd; by_cases h : FB l
        · simp [h]
        · simp [h, hBf m s'' hB l h]
      rwa [e] at h1
  · rintro ⟨m, hB, hA⟩
    refine ⟨upd s s'' FA, ?_, ?_⟩
    · have h1 := (hAi m s'' s).1 hA
      have e1 : upd m s FB = s := by
        funext l; unfold upd; by_cases h : FB l
        · simp [h]
        · simp [h, hBf s m hB l h]
      have e2 : upd s'' s FB = upd s s'' FA := by
        funext l; unfold upd
        by_cases hb : FB l
        · have : ¬FA l := fun ha => hdisj l ⟨ha, hb⟩
          simp [hb, this]
        · by_cases ha : FA l
          · simp [ha, hb]
          · simp [ha, hb, hAf m s'' hA l ha, hBf s m hB l hb]
      rwa [e1, e2] at h1
    · have h1 := (hBi s m s'').1 hB
      have e : upd m s'' FA = s'' := by
        funext l; unfold upd; by_cases h : FA l
        · simp [h]
        · simp [h, hAf m s'' hA l h]
      rwa [e] at h1

/-! ### What an expression reads

`Indep` is a semantic condition. For expressions without history (`prev`, `heldFor`) that read variables of
single entities only, it follows from the variables they mention: only those lanes can influence the value. -/

/-- Variables an expression reads in the old state (`q = false`) or the new one (`q = true`). -/
def Expr.rd (q : Bool) : Expr → List Nat
  | .var x _ p => if p = q then [x] else []
  | .add a b | .mul a b | .div a b | .eq a b | .lt a b | .and a b => a.rd q ++ b.rd q
  | .not a => a.rd q
  | .ite c a b => c.rd q ++ a.rd q ++ b.rd q
  | .some _ _ b | .count _ _ b => b.rd q
  | _ => []

/-- No history and only variables read without instance names (those of single entities, on lane `⟨x, []⟩`). -/
def Expr.flat : Expr → Bool
  | .var _ ns _ => ns.isEmpty
  | .add a b | .mul a b | .div a b | .eq a b | .lt a b | .and a b => a.flat && b.flat
  | .not a => a.flat
  | .ite c a b => c.flat && a.flat && b.flat
  | .some _ _ b | .count _ _ b => b.flat
  | .prev _ | .heldFor _ | .heldGe _ _ | .since _ => false
  | _ => true

/-- Models that agree on the lanes of the mentioned variables (and everything else) give a flat expression
the same value. -/
theorem eval_congr {M M' : Model} (e : Expr) (hf : e.flat = true)
    (i : Nat) (hl : ∀ x, x ∈ e.rd false → M.state i ⟨x, []⟩ = M'.state i ⟨x, []⟩)
    (hn : ∀ x, x ∈ e.rd true → M.next i ⟨x, []⟩ = M'.next i ⟨x, []⟩)
    (hr : M.known = M'.known ∧ M.isA = M'.isA ∧ M.param = M'.param ∧ M.text = M'.text ∧ M.ord = M'.ord ∧
      M.alive = M'.alive ∧ M.aliveNext = M'.aliveNext) :
    ∀ β, eval M β e i = eval M' β e i := by
  obtain ⟨hI, hR, hP, hT, hO, hA, hAn⟩ := hr
  induction e with
  | const v => intros; rfl
  | var x ns p =>
    intro β
    have hns : ns = [] := by simpa [Expr.flat] using hf
    subst hns
    cases p
    · simpa [eval, readLane] using hl x (by simp [Expr.rd])
    · simpa [eval, readLane] using hn x (by simp [Expr.rd])
  | name n => intros; rfl
  | member n en p => intros; simp [eval, hI, hA, hAn]
  | param p => intros; simp [eval, hP]
  | text w => intros; simp [eval, hT]
  | since ev => simp [Expr.flat] at hf
  | prev a _ => simp [Expr.flat] at hf
  | heldFor a _ => simp [Expr.flat] at hf
  | heldGe a d _ _ => simp [Expr.flat] at hf
  | add a b iha ihb | mul a b iha ihb | div a b iha ihb
  | eq a b iha ihb | lt a b iha ihb | and a b iha ihb =>
    simp only [Expr.flat, Bool.and_eq_true] at hf
    intro β
    simp only [eval, hO, iha hf.1 (fun x h => hl x (by simp [Expr.rd, h])) (fun x h => hn x (by simp [Expr.rd, h])) β,
      ihb hf.2 (fun x h => hl x (by simp [Expr.rd, h])) (fun x h => hn x (by simp [Expr.rd, h])) β]
  | not a ih =>
    intro β
    simp only [eval, ih hf hl hn β]
  | ite c a b ihc iha ihb =>
    simp only [Expr.flat, Bool.and_eq_true] at hf
    intro β
    simp only [eval, ihc hf.1.1 (fun x h => hl x (by simp [Expr.rd, h])) (fun x h => hn x (by simp [Expr.rd, h])) β,
      iha hf.1.2 (fun x h => hl x (by simp [Expr.rd, h])) (fun x h => hn x (by simp [Expr.rd, h])) β,
      ihb hf.2 (fun x h => hl x (by simp [Expr.rd, h])) (fun x h => hn x (by simp [Expr.rd, h])) β]
  | some n en body ih =>
    intro β
    have hc : candidates M en β i = candidates M' en β i := by unfold candidates; rw [hI, hA]
    simp only [eval, hc]
    congr 2
    exact List.map_congr_left fun j _ => by rw [ih hf hl hn _]
  | count n en body ih =>
    intro β
    have hc : candidates M en β i = candidates M' en β i := by unfold candidates; rw [hI, hA]
    simp only [eval, hc]
    have hm : ∀ js : List Inst, js.map (fun j => (eval M ((n, en, j) :: β) body i).asB) = js.map (fun j => (eval M' ((n, en, j) :: β) body i).asB) :=
      fun js => List.map_congr_left fun j _ => by rw [ih hf hl hn _]
    simp only [hm]

end Hazardfox
