When the project has a semantics/ folder at its top, it holds a domain model that its check ties to the code.
A change that renames or moves a file or function the model points at, or adds or drops a term or rule in the code, and leaves semantics/ as it was, is a finding.
So is a change that edits semantics/ to make the check pass without the code agreeing: a shape loosened or removed, a pointer deleted instead of repointed, or a rule dropped only because the code stopped meeting it.
A change that renames a term in the model alone, or adds a rule the code already meets, is not.
A change that moves nothing on the model, such as a docs or test edit, is not a finding for this section.
