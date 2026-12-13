# Bark's host for Ladybird pages. `apps/shell/scripts/ladybird.ts` adds this directory to a Ladybird checkout's UI, after
# the `ladybird` target, so that the host sits beside the Hub and the other helpers in Ladybird.app/Contents/MacOS, where
# Ladybird looks for them and for its resources.
add_executable(BarkLadybird BarkLadybird.cpp)
target_include_directories(BarkLadybird PRIVATE
    ${CMAKE_BINARY_DIR}
    ${CMAKE_BINARY_DIR}/Services
    ${LADYBIRD_SOURCE_DIR}
    ${LADYBIRD_SOURCE_DIR}/Services
)
target_link_libraries(BarkLadybird PRIVATE AK LibCore LibGfx LibIPC LibMain LibURL LibWebView hubipc)
set_target_properties(BarkLadybird PROPERTIES RUNTIME_OUTPUT_DIRECTORY "$<TARGET_FILE_DIR:ladybird>")
add_dependencies(BarkLadybird ladybird)
