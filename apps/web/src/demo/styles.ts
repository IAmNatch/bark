import base from "./pages.css?inline"
import trip from "./sites/trip.css?inline"
import studio from "./sites/studio.css?inline"
import work from "./sites/workspaces.css?inline"
import directory from "./sites/directory.css?inline"
import dog from "./sites/dog.css?inline"
import space from "./sites/space.css?inline"
import radio from "./sites/radio.css?inline"

// The live view and its screenshots share the same cascade, including the document reset.
export const css = [base, trip, studio, work, directory, dog, radio, space].join("\n")
