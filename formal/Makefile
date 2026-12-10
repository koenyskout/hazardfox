# Lean library (proofs) and the PDF
.PHONY: all lean pdf clean
all: lean pdf
lean:
	cd lean && lake build
pdf:
	latexmk -pdf -interaction=nonstopmode -halt-on-error hazardfox.tex
clean:
	latexmk -C hazardfox.tex; cd lean && lake clean
